import type { Course } from '../types';
import { DEMO_STUDENTS, generateCohort, promptPoolFromCourse } from './demoCohort';
import { getPromptTermInfo } from '../data/commandTerms';
import type { Assignment, ClassAttempt, ClassRecord } from './classRecords';

/**
 * A demo class for the Teacher hub, built from the same deterministic cohort the
 * Supabase demo seed uses (utils/demoCohort.ts), so a teacher can see what the hub
 * does before any real student has handed work in. The class and every student
 * carry "(Demo)" in their names, and the record is marked `demo`.
 *
 * Two things are added to the cohort's attempts so the hub has something to show:
 *   - The cohort names its criteria "Criterion 1" and so on. Those match no marking
 *     theme, so the common weaknesses panel would stay empty. Each criterion is
 *     given a realistic wording for the question's verb instead.
 *   - The at-risk student's recent answers are marked as leaning on AI wording, so
 *     that flag can be seen working.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Criterion wordings by the cognitive tier of the question's verb. */
const LOWER_TIER = [
  'Identifies the relevant features accurately',
  'Uses subject terminology correctly',
  'Communicates in a clear and logical structure',
];
const HIGHER_TIER = [
  'Explains how the cause leads to the effect',
  'Supports each point with a specific example',
  'Makes a reasoned judgement with a clear conclusion',
];

export const demoCourseKey = (course: Course): 'software' | 'enterprise' =>
  /software/i.test(course.name) ? 'software' : 'enterprise';

export interface DemoClass {
  record: ClassRecord;
  attempts: ClassAttempt[];
}

export const buildDemoClass = (
  course: Course,
  ownerId: string,
  now: number,
  makeId: (prefix: string) => string
): DemoClass => {
  const key = demoCourseKey(course);
  const pool = promptPoolFromCourse(course, key);
  if (!pool.length) {
    throw new Error(`${course.name} has no marked questions to build a demo class from.`);
  }
  const specs = DEMO_STUDENTS.filter((s) => s.classKeys?.includes(key)).map((s) => ({
    ...s,
    courses: [key],
  }));
  const cohort = generateCohort({ prompts: pool, students: specs });
  const byPrompt = new Map(pool.map((p) => [p.id, p]));

  const record: ClassRecord = {
    id: makeId('class'),
    ownerId,
    name: `${course.name} (Demo)`,
    courseIds: [course.id],
    students: specs.map((s) => ({
      id: makeId('student'),
      name: s.displayName,
      username: s.username,
    })),
    createdAt: new Date(now).toISOString(),
    demo: true,
  };
  const studentIdOf = new Map(record.students.map((s) => [s.username!, s.id]));
  const atRisk = new Set(specs.filter((s) => s.archetype === 'atRisk').map((s) => s.username));

  const counts = new Map<string, number>();
  const attempts: ClassAttempt[] = cohort.attempts.map((a, index) => {
    const prompt = byPrompt.get(a.promptId)!;
    const tier = getPromptTermInfo(prompt).tier;
    const wordings = tier <= 2 ? LOWER_TIER : HIGHER_TIER;
    const turn = index % wordings.length;
    const countKey = `${a.username}\u0000${a.promptId}`;
    const attemptNumber = (counts.get(countKey) ?? 0) + 1;
    counts.set(countKey, attemptNumber);
    // Spread a day's answers through the afternoon, never into the future.
    const at = new Date(now - a.daysAgo * DAY_MS - ((index % 6) + 1) * 60 * 60 * 1000);
    const studentId = studentIdOf.get(a.username)!;
    return {
      id: makeId('attempt'),
      owner: studentId,
      classId: record.id,
      studentId,
      promptId: a.promptId,
      at: at.toISOString(),
      attemptNumber,
      draft: a.draft,
      wordCount: a.wordCount,
      totalMarks: a.totalMarks,
      verb: prompt.verb ?? 'UNSPECIFIED',
      result: {
        ...a.evaluation,
        criteria: a.evaluation.criteria.map((c, i) => ({
          ...c,
          criterion: wordings[(i + turn) % wordings.length],
        })),
      },
      assisted: atRisk.has(a.username) && a.daysAgo <= 14,
      aiShare: atRisk.has(a.username) && a.daysAgo <= 14 ? 0.3 : 0,
    };
  });

  // Two assignments from the questions the class answered most: one past its due
  // date, so some students show as overdue, and one still open.
  const answered = new Map<string, number>();
  for (const a of attempts) answered.set(a.promptId, (answered.get(a.promptId) ?? 0) + 1);
  const popular = [...answered.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);
  const localDay = (ms: number) => {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const assignments: Assignment[] = [];
  if (popular.length >= 6) {
    assignments.push(
      {
        id: makeId('assignment'),
        title: 'Revision set 2',
        promptIds: popular.slice(3, 6),
        dueOn: localDay(now + 5 * DAY_MS),
        createdAt: new Date(now - 2 * DAY_MS).toISOString(),
      },
      {
        id: makeId('assignment'),
        title: 'Revision set 1',
        promptIds: popular.slice(0, 3),
        dueOn: localDay(now - 7 * DAY_MS),
        createdAt: new Date(now - 21 * DAY_MS).toISOString(),
      }
    );
  }

  return { record: assignments.length ? { ...record, assignments } : record, attempts };
};
