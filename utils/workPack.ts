import { z } from 'zod';
import type { Course, EvaluationResult } from '../types';
import type { JournalAttempt } from '../services/attemptJournal';
import { indexQuestions } from './questionIndex';
import { canonicalPromptId } from './mergedPrompts';
import type { ClassAttempt, ClassRecord, ClassStudent, QuestionSnapshot } from './classRecords';

/**
 * A work pack: a student's marked answers, saved as one file to hand in.
 *
 * Until Supabase is set up, every student's attempts live only on their own
 * device, so a teacher has no way to see a class's work. A work pack is the hand-in:
 * the student saves it from their progress dashboard and gives it to their teacher
 * (by email, Google Classroom or a USB stick), and the teacher adds it to a class
 * in the Teacher hub. Adding the same pack twice adds nothing twice.
 *
 * It holds the student's own drafts and the marker's feedback, so it is theirs to
 * hand in or not. It never holds the device's account id.
 */

export const WORK_PACK_KIND = 'band6-work-pack';
export const WORK_PACK_VERSION = 1;

export interface WorkPackStudent {
  name: string;
  username?: string;
}

export type WorkPackAttempt = Omit<JournalAttempt, 'owner'> & { snapshot?: QuestionSnapshot };

export interface WorkPack {
  kind: typeof WORK_PACK_KIND;
  version: number;
  exportedAt: string;
  student: WorkPackStudent;
  attempts: WorkPackAttempt[];
}

/** Builds the pack from the student's journal, with where each question sat. */
export const buildWorkPack = (
  attempts: JournalAttempt[],
  courses: Course[],
  student: WorkPackStudent,
  now: Date = new Date()
): WorkPack => {
  const places = indexQuestions(courses);
  return {
    kind: WORK_PACK_KIND,
    version: WORK_PACK_VERSION,
    exportedAt: now.toISOString(),
    student: {
      name: student.name.trim() || 'Student',
      ...(student.username ? { username: student.username } : {}),
    },
    attempts: attempts.map(({ owner: _owner, ...rest }) => {
      const place = places.get(rest.promptId);
      const snapshot: QuestionSnapshot | undefined = place
        ? {
            question: place.prompt.question,
            courseName: place.course.name,
            topicName: place.topicName,
            dotPoint: place.dotPoint,
            ...(place.prompt.linkedOutcomes?.length
              ? { outcomes: [...place.prompt.linkedOutcomes] }
              : {}),
          }
        : undefined;
      return snapshot ? { ...rest, snapshot } : rest;
    }),
  };
};

/** A file name a teacher can sort a folder of hand-ins by. */
export const workPackFileName = (pack: WorkPack): string => {
  const who =
    pack.student.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'student';
  return `band6-work-${who}-${pack.exportedAt.slice(0, 10)}.json`;
};

// ----------------------------------------------------------------------------
// Reading a pack back
// ----------------------------------------------------------------------------

const criterionSchema = z
  .object({
    criterion: z.string(),
    mark: z.number(),
    maxMark: z.number(),
    feedback: z.string().default(''),
  })
  .passthrough();

const resultSchema = z
  .object({
    overallMark: z.number(),
    overallBand: z.number(),
    overallFeedback: z.string().default(''),
    strengths: z.array(z.string()).default([]),
    improvements: z.array(z.string()).default([]),
    criteria: z.array(criterionSchema).default([]),
  })
  .passthrough();

const snapshotSchema = z.object({
  question: z.string(),
  courseName: z.string().optional(),
  topicName: z.string().optional(),
  dotPoint: z.string().optional(),
  outcomes: z.array(z.string()).optional(),
});

const attemptSchema = z.object({
  id: z.string().min(1),
  // A pack saved before a question was merged still lands on the question that stands for it.
  promptId: z
    .string()
    .min(1)
    .transform((id) => canonicalPromptId(id)),
  at: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'not a date'),
  attemptNumber: z.number().int().min(1),
  retryOf: z.string().optional(),
  draft: z.string().default(''),
  wordCount: z.number().default(0),
  totalMarks: z.number().min(0),
  verb: z.string().default('UNSPECIFIED'),
  writingMode: z.string().optional(),
  result: resultSchema,
  assisted: z.boolean().default(false),
  aiShare: z.number().default(0),
  snapshot: snapshotSchema.optional(),
});

const packSchema = z.object({
  kind: z.literal(WORK_PACK_KIND),
  version: z.number().int(),
  exportedAt: z.string(),
  student: z.object({ name: z.string().min(1), username: z.string().optional() }),
  attempts: z.array(attemptSchema),
});

/** Either the pack, or why the file is not one. */
export type ParsedPack = { pack: WorkPack; error: null } | { pack: null; error: string };

/** Reads a file's text as a work pack, or says plainly why it is not one. */
export const parseWorkPack = (text: string): ParsedPack => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { pack: null, error: 'This file is not a work pack (it could not be read as JSON).' };
  }
  if (!raw || typeof raw !== 'object' || (raw as { kind?: unknown }).kind !== WORK_PACK_KIND) {
    return { pack: null, error: 'This file is not a Band 6 Writing work pack.' };
  }
  if (((raw as { version?: unknown }).version as number) > WORK_PACK_VERSION) {
    return {
      pack: null,
      error:
        'This work pack was saved by a newer version of the app. Reload the page and try again.',
    };
  }
  const parsed = packSchema.safeParse(raw);
  if (!parsed.success) {
    return { pack: null, error: 'This work pack is damaged and could not be read.' };
  }
  return { pack: parsed.data as unknown as WorkPack, error: null };
};

// ----------------------------------------------------------------------------
// Adding a pack to a class
// ----------------------------------------------------------------------------

const normaliseName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Match an account first. Name matching requires one unambiguous roll entry. */
export const matchStudent = (
  students: ClassStudent[],
  who: WorkPackStudent
): ClassStudent | null => {
  if (who.username) {
    const accounts = students.filter((student) => student.username === who.username);
    if (accounts.length > 0) return accounts.length === 1 ? accounts[0] : null;
  }
  const names = students.filter(
    (student) => normaliseName(student.name) === normaliseName(who.name)
  );
  if (names.length !== 1 || (who.username && names[0].username)) return null;
  return names[0];
};

export interface MergeResult {
  record: ClassRecord;
  student: ClassStudent;
  /** True when the pack's student was not on the roll and has been added. */
  addedToRoll: boolean;
  /** New attempts to store. */
  attempts: ClassAttempt[];
  /** Attempts already in the record, left alone. */
  skipped: number;
}

/**
 * Works out what a pack adds to a class. Pure: the caller stores the result.
 * `makeId` names a student added to the roll.
 */
export const mergeWorkPack = (
  record: ClassRecord,
  existingIds: Set<string>,
  pack: WorkPack,
  makeId: () => string
): MergeResult => {
  const known = matchStudent(record.students, pack.student);
  const linkedAccount = known && !known.username && pack.student.username;
  const student: ClassStudent = known
    ? linkedAccount
      ? { ...known, username: pack.student.username }
      : known
    : {
        id: makeId(),
        name: pack.student.name.trim(),
        ...(pack.student.username ? { username: pack.student.username } : {}),
      };
  const nextRecord: ClassRecord = !known
    ? { ...record, students: [...record.students, student] }
    : linkedAccount
      ? {
          ...record,
          students: record.students.map((entry) => (entry.id === known.id ? student : entry)),
        }
      : record;

  const attempts: ClassAttempt[] = [];
  let skipped = 0;
  for (const a of pack.attempts) {
    if (existingIds.has(a.id)) {
      skipped += 1;
      continue;
    }
    attempts.push({
      ...a,
      result: a.result as EvaluationResult,
      owner: student.id,
      classId: record.id,
      studentId: student.id,
    });
  }
  return { record: nextRecord, student, addedToRoll: !known, attempts, skipped };
};
