import type { Course, Prompt } from '../types';
import type { JournalAttempt } from '../services/attemptJournal';
import { themeOf } from './studentDashboard';
import { formatVerbLabel } from './profileHistory';
import { indexQuestions, type QuestionPlace } from './questionIndex';

/**
 * A teacher's class records, and the class-wide figures built from them.
 *
 * Why this exists alongside Class Insights:
 *   - Class Insights and Student Progress read server-side RPCs, so they only
 *     work once Supabase is set up, and even then the server keeps one row per
 *     question (`responses`) and marks without feedback (`response_events`).
 *     Neither says which criteria a class keeps missing.
 *   - Each student's full marking already lives in their attempt journal
 *     (services/attemptJournal.ts). A class record is the teacher's copy of those
 *     journals: the roll, plus every attempt the students handed in.
 *
 * Today the attempts arrive as work packs students hand in (utils/workPack.ts),
 * or from the demo class. Once Supabase is set up, the same record can be filled
 * from the server instead; everything below is a pure function of the record, its
 * attempts and the loaded courses, so it does not care where they came from.
 */

/** One student on a class roll. */
export interface ClassStudent {
  id: string;
  name: string;
  /** The account name the student's work packs carry, when they had one. */
  username?: string;
}

export interface ClassRecord {
  id: string;
  /** The teacher account that keeps this record on this device. */
  ownerId: string;
  name: string;
  /** The courses the class studies. Empty means "whatever its work touches". */
  courseIds: string[];
  students: ClassStudent[];
  createdAt: string;
  /** Set on the generated demo class, so the hub can label it plainly. */
  demo?: boolean;
  /** Work the teacher has set the class, newest first. */
  assignments?: Assignment[];
}

/** A set of questions the class is asked to answer, with an optional due date. */
export interface Assignment {
  id: string;
  title: string;
  promptIds: string[];
  /** The last day to hand in, as YYYY-MM-DD, read as the end of that day. */
  dueOn?: string;
  createdAt: string;
}

/** The moment an assignment falls due: the end of its due day, local time. */
export const dueTime = (dueOn: string): number => {
  const [y, m, d] = dueOn.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999).getTime();
};

/** Questions of an assignment a student has answered at least once. */
export const answeredOf = (assignment: Assignment, mine: JournalAttempt[]): number => {
  const done = new Set(mine.map((a) => a.promptId));
  return assignment.promptIds.filter((id) => done.has(id)).length;
};

/** Assignments past their due date that this student has not finished. */
export const overdueFor = (
  assignments: Assignment[] | undefined,
  mine: JournalAttempt[],
  now: number
): Assignment[] =>
  (assignments ?? []).filter(
    (a) =>
      a.dueOn &&
      a.promptIds.length > 0 &&
      now > dueTime(a.dueOn) &&
      answeredOf(a, mine) < a.promptIds.length
  );

/**
 * Where a question sat in the student's library when they handed the work in.
 * Kept so an attempt still reads sensibly when the teacher's library does not
 * hold the question, such as one the student wrote themselves.
 */
export interface QuestionSnapshot {
  question: string;
  courseName?: string;
  topicName?: string;
  dotPoint?: string;
  outcomes?: string[];
}

/** One marked attempt in a class record. `owner` is the student's roll id. */
export interface ClassAttempt extends JournalAttempt {
  classId: string;
  studentId: string;
  snapshot?: QuestionSnapshot;
  /** The teacher's own mark, when they have moderated the AI's. */
  moderation?: Moderation;
}

/**
 * A teacher's mark for an answer, kept beside the AI's rather than over it, so
 * the class can see how far the two agree.
 */
export interface Moderation {
  mark: number;
  note?: string;
  /** Who moderated, as the teacher's display name. */
  by: string;
  at: string;
}

/** The mark that counts: the teacher's when they have moderated, else the AI's. */
export const markOf = (a: JournalAttempt & { moderation?: Moderation }): number =>
  a.moderation ? a.moderation.mark : a.result.overallMark;

// ----------------------------------------------------------------------------
// Where each question sits
// ----------------------------------------------------------------------------

// The question index lives in its own small module, which a student's work pack
// also needs, so this file and the rest of the teacher tooling stay out of the
// first load (see the `teacher` chunk in vite.config.ts).
export { indexQuestions };
export type { QuestionPlace };

/**
 * The text of the question an attempt answered, from the library or the snapshot.
 * Backtick code ticks are dropped: a question that names a table as `Players` read as
 * raw markup in the hub and the printed report. The words inside stay as they are.
 */
export const questionText = (attempt: ClassAttempt, places: Map<string, QuestionPlace>): string =>
  (
    places.get(attempt.promptId)?.prompt.question ??
    attempt.snapshot?.question ??
    'A question that is not in your library'
  ).replace(/`([^`]+)`/g, '$1');

/** The courses a class is about: its own list, or the courses its work touches. */
export const classCourses = (
  record: ClassRecord,
  attempts: ClassAttempt[],
  courses: Course[]
): Course[] => {
  if (record.courseIds.length) {
    return courses.filter((c) => record.courseIds.includes(c.id));
  }
  const places = indexQuestions(courses);
  const touched = new Set<string>();
  for (const a of attempts) {
    const place = places.get(a.promptId);
    if (place) touched.add(place.course.id);
  }
  return courses.filter((c) => touched.has(c.id));
};

// ----------------------------------------------------------------------------
// Small helpers
// ----------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

/** Marks awarded as a share of the question's total, 0–1, the teacher's mark winning. */
export const shareOfAttempt = (a: JournalAttempt & { moderation?: Moderation }): number =>
  a.totalMarks > 0 ? Math.max(0, Math.min(1, markOf(a) / a.totalMarks)) : 0;

const average = (values: number[]): number | null =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

const byTime = (a: ClassAttempt, b: ClassAttempt) =>
  a.at < b.at ? -1 : a.at > b.at ? 1 : a.attemptNumber - b.attemptNumber;

/**
 * Each student's latest attempt at each question. A question's standing is its
 * latest attempt, the rule the student's own dashboard uses, so a student who
 * rewrote a 3/6 into a 5/6 is credited with the 5.
 */
export const latestAttempts = (attempts: ClassAttempt[]): ClassAttempt[] => {
  const latest = new Map<string, ClassAttempt>();
  for (const a of [...attempts].sort(byTime)) {
    latest.set(`${a.studentId}\u0000${a.promptId}`, a);
  }
  return [...latest.values()];
};

/** "42%" for a share, "–" when nothing is known. */
export const formatShare = (share: number | null): string =>
  share == null ? '–' : `${Math.round(share * 100)}%`;

// ----------------------------------------------------------------------------
// Syllabus coverage
// ----------------------------------------------------------------------------

export interface CoverageRow {
  key: string;
  label: string;
  /** A second line under the label, such as an outcome's wording. */
  detail?: string;
  /** Questions in the library for this part of the syllabus. */
  questions: number;
  /** Of those, how many any student has answered. */
  attempted: number;
  /** Students on the roll who have answered at least one of them. */
  students: number;
  /** Mean share of the marks across the students' latest attempts, or null when none. */
  share: number | null;
}

export interface CoverageTopic extends CoverageRow {
  dotPoints: CoverageRow[];
}

export interface ClassCoverage {
  topics: CoverageTopic[];
  outcomes: CoverageRow[];
  /** Dot points with at least one question in the library. */
  dotPoints: number;
  /** Of those, how many no student has touched. */
  untouched: number;
  /** Work on questions outside the class's courses, when there is any. */
  other: CoverageRow | null;
}

interface Tally {
  questionIds: Set<string>;
  attemptedIds: Set<string>;
  studentIds: Set<string>;
  shares: number[];
}

const newTally = (): Tally => ({
  questionIds: new Set(),
  attemptedIds: new Set(),
  studentIds: new Set(),
  shares: [],
});

const rowOf = (key: string, label: string, t: Tally, detail?: string): CoverageRow => ({
  key,
  label,
  ...(detail ? { detail } : {}),
  questions: t.questionIds.size,
  attempted: t.attemptedIds.size,
  students: t.studentIds.size,
  share: average(t.shares),
});

export const buildCoverage = (
  latest: ClassAttempt[],
  courses: Course[],
  rollIds: Set<string>
): ClassCoverage => {
  const byPrompt = new Map<string, ClassAttempt[]>();
  for (const a of latest) {
    if (!rollIds.has(a.studentId)) continue;
    const list = byPrompt.get(a.promptId) ?? [];
    list.push(a);
    byPrompt.set(a.promptId, list);
  }

  const topics: CoverageTopic[] = [];
  const outcomes = new Map<string, { tally: Tally; label: string; detail?: string }>();
  const inCourses = new Set<string>();
  let dotPoints = 0;
  let untouched = 0;

  const add = (tally: Tally, prompt: Prompt) => {
    tally.questionIds.add(prompt.id);
    for (const a of byPrompt.get(prompt.id) ?? []) {
      tally.attemptedIds.add(prompt.id);
      tally.studentIds.add(a.studentId);
      tally.shares.push(shareOfAttempt(a));
    }
  };

  for (const course of courses) {
    const outcomeText = new Map((course.outcomes ?? []).map((o) => [o.code, o.description]));
    for (const topic of course.topics ?? []) {
      const topicTally = newTally();
      const rows: CoverageRow[] = [];
      for (const sub of topic.subTopics ?? []) {
        for (const dot of sub.dotPoints ?? []) {
          const prompts = dot.prompts ?? [];
          if (!prompts.length) continue;
          const dotTally = newTally();
          for (const prompt of prompts) {
            inCourses.add(prompt.id);
            add(dotTally, prompt);
            add(topicTally, prompt);
            for (const code of prompt.linkedOutcomes ?? []) {
              const entry = outcomes.get(code) ?? {
                tally: newTally(),
                label: code,
                detail: outcomeText.get(code),
              };
              add(entry.tally, prompt);
              outcomes.set(code, entry);
            }
          }
          dotPoints += 1;
          if (dotTally.attemptedIds.size === 0) untouched += 1;
          rows.push(rowOf(dot.id, dot.description, dotTally));
        }
      }
      if (!rows.length) continue;
      topics.push({ ...rowOf(topic.id, topic.name, topicTally), dotPoints: rows });
    }
  }

  const otherTally = newTally();
  for (const [promptId, list] of byPrompt) {
    if (inCourses.has(promptId)) continue;
    otherTally.questionIds.add(promptId);
    otherTally.attemptedIds.add(promptId);
    for (const a of list) {
      otherTally.studentIds.add(a.studentId);
      otherTally.shares.push(shareOfAttempt(a));
    }
  }

  return {
    topics,
    outcomes: [...outcomes.entries()]
      .map(([code, { tally, label, detail }]) => rowOf(code, label, tally, detail))
      .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true })),
    dotPoints,
    untouched,
    other: otherTally.questionIds.size
      ? rowOf('other', 'Questions outside these courses', otherTally)
      : null,
  };
};

// ----------------------------------------------------------------------------
// Common weaknesses
// ----------------------------------------------------------------------------

export interface ClassWeakness {
  key: string;
  label: string;
  advice: string;
  /** Students who lost marks on this on at least one latest attempt. */
  students: number;
  /** Different questions it cost marks on. */
  questions: number;
  marksLost: number;
}

export interface VerbRow {
  key: string;
  label: string;
  /** Mean share of the marks across the latest attempts at questions with this verb. */
  share: number;
  answers: number;
  students: number;
}

/**
 * The marking habits that cost the class marks, most widespread first.
 *
 * Criteria are written fresh for each question, so they are grouped by theme
 * (the same themes the student's own dashboard uses). A criterion that matches no
 * theme is left out rather than guessed at.
 */
export const buildWeaknesses = (latest: ClassAttempt[]): ClassWeakness[] => {
  const groups = new Map<
    string,
    { label: string; advice: string; students: Set<string>; prompts: Set<string>; lost: number }
  >();
  for (const a of latest) {
    for (const c of a.result.criteria ?? []) {
      const lost = (c.maxMark ?? 0) - (c.mark ?? 0);
      if (!(lost > 0)) continue;
      const theme = themeOf(c.criterion ?? '');
      if (!theme) continue;
      const g = groups.get(theme.key) ?? {
        label: theme.label,
        advice: theme.advice,
        students: new Set<string>(),
        prompts: new Set<string>(),
        lost: 0,
      };
      g.students.add(a.studentId);
      g.prompts.add(a.promptId);
      g.lost += lost;
      groups.set(theme.key, g);
    }
  }
  return [...groups.entries()]
    .map(([key, g]) => ({
      key,
      label: g.label,
      advice: g.advice,
      students: g.students.size,
      questions: g.prompts.size,
      marksLost: g.lost,
    }))
    .sort((a, b) => b.students - a.students || b.marksLost - a.marksLost);
};

/** How the class goes on each command verb, weakest first. */
export const buildVerbRows = (latest: ClassAttempt[]): VerbRow[] => {
  const groups = new Map<string, { shares: number[]; students: Set<string> }>();
  for (const a of latest) {
    const key = a.verb || 'UNSPECIFIED';
    const g = groups.get(key) ?? { shares: [], students: new Set<string>() };
    g.shares.push(shareOfAttempt(a));
    g.students.add(a.studentId);
    groups.set(key, g);
  }
  return [...groups.entries()]
    .map(([key, g]) => ({
      key,
      label: formatVerbLabel(key),
      share: average(g.shares) ?? 0,
      answers: g.shares.length,
      students: g.students.size,
    }))
    .sort((a, b) => a.share - b.share || b.answers - a.answers);
};

// ----------------------------------------------------------------------------
// Students who may need help
// ----------------------------------------------------------------------------

export type FlagKind = 'low' | 'falling' | 'inactive' | 'assisted' | 'overdue';

export interface StudentFlag {
  kind: FlagKind;
  label: string;
  detail: string;
}

export interface StudentSummary {
  student: ClassStudent;
  attempts: number;
  questions: number;
  /** Mean share across the student's latest attempt at each question. */
  share: number | null;
  lastAt: string | null;
  /** Share of each attempt, oldest first, for a small trend line. */
  trend: number[];
  flags: StudentFlag[];
}

/** A student averaging below this share of the marks is flagged. */
export const LOW_SHARE = 0.5;
/** Questions needed before an average is trusted enough to flag. */
export const LOW_MIN_QUESTIONS = 3;
/** A drop in average share of this much, last three answers against the three before. */
export const FALLING_DROP = 0.15;
/** Days without a new answer before a student is flagged as gone quiet. */
export const QUIET_DAYS = 14;
/** Recent answers looked at for AI-leaning wording. */
const ASSISTED_WINDOW = 5;
const ASSISTED_MIN = 3;

export const summariseStudent = (
  student: ClassStudent,
  mine: ClassAttempt[],
  now: number
): StudentSummary => {
  const ordered = [...mine].sort(byTime);
  const latest = latestAttempts(ordered);
  const trend = ordered.map(shareOfAttempt);
  const share = average(latest.map(shareOfAttempt));
  const lastAt = ordered.length ? ordered[ordered.length - 1].at : null;
  const flags: StudentFlag[] = [];

  if (!ordered.length) {
    flags.push({
      kind: 'inactive',
      label: 'No work yet',
      detail: 'No marked answers have come in from this student.',
    });
  } else {
    const days = Math.floor((now - new Date(lastAt!).getTime()) / DAY_MS);
    if (days >= QUIET_DAYS) {
      flags.push({
        kind: 'inactive',
        label: 'Gone quiet',
        detail: `Nothing new for ${days} days.`,
      });
    }
  }

  if (share != null && latest.length >= LOW_MIN_QUESTIONS && share < LOW_SHARE) {
    flags.push({
      kind: 'low',
      label: 'Low marks',
      detail: `Averaging ${formatShare(share)} of the marks across ${latest.length} questions.`,
    });
  }

  if (trend.length >= 6) {
    const last = average(trend.slice(-3))!;
    const before = average(trend.slice(-6, -3))!;
    if (before - last >= FALLING_DROP) {
      flags.push({
        kind: 'falling',
        label: 'Marks falling',
        detail: `The last three answers averaged ${formatShare(last)}, down from ${formatShare(before)}.`,
      });
    }
  }

  const recent = ordered.slice(-ASSISTED_WINDOW);
  const leaning = recent.filter((a) => a.assisted).length;
  if (leaning >= ASSISTED_MIN) {
    flags.push({
      kind: 'assisted',
      label: 'Leaning on AI wording',
      detail: `${leaning} of the last ${recent.length} answers reused wording from AI feedback.`,
    });
  }

  return {
    student,
    attempts: ordered.length,
    questions: latest.length,
    share,
    lastAt,
    trend,
    flags,
  };
};

/** Flags that point at learning rather than at activity alone. */
const WEIGHT: Record<FlagKind, number> = {
  low: 3,
  falling: 3,
  overdue: 2,
  assisted: 2,
  inactive: 1,
};

export const flagWeight = (s: StudentSummary): number =>
  s.flags.reduce((sum, f) => sum + WEIGHT[f.kind], 0);

/** Students with at least one flag, most concern first. */
export const needingHelp = (students: StudentSummary[]): StudentSummary[] =>
  students
    .filter((s) => s.flags.length > 0)
    .sort(
      (a, b) =>
        flagWeight(b) - flagWeight(a) ||
        (a.share ?? 1) - (b.share ?? 1) ||
        a.student.name.localeCompare(b.student.name)
    );

// ----------------------------------------------------------------------------
// The whole overview
// ----------------------------------------------------------------------------

export interface ClassOverview {
  students: StudentSummary[];
  coverage: ClassCoverage;
  weaknesses: ClassWeakness[];
  verbs: VerbRow[];
  totals: {
    attempts: number;
    questions: number;
    /** Students with any answer in the last `QUIET_DAYS` days. */
    activeStudents: number;
    share: number | null;
  };
}

export const buildClassOverview = (
  record: ClassRecord,
  attempts: ClassAttempt[],
  courses: Course[],
  now: number = Date.now()
): ClassOverview => {
  const rollIds = new Set(record.students.map((s) => s.id));
  const onRoll = attempts.filter((a) => rollIds.has(a.studentId));
  const latest = latestAttempts(onRoll);
  const byStudent = new Map<string, ClassAttempt[]>();
  for (const a of onRoll) {
    const list = byStudent.get(a.studentId) ?? [];
    list.push(a);
    byStudent.set(a.studentId, list);
  }
  const students = record.students
    .map((s) => {
      const mine = byStudent.get(s.id) ?? [];
      const summary = summariseStudent(s, mine, now);
      const late = overdueFor(record.assignments, mine, now);
      if (late.length) {
        summary.flags.push({
          kind: 'overdue',
          label: 'Overdue work',
          detail: `Not finished by the due date: ${late.map((a) => a.title).join(', ')}.`,
        });
      }
      return summary;
    })
    .sort((a, b) => a.student.name.localeCompare(b.student.name));

  return {
    students,
    coverage: buildCoverage(latest, classCourses(record, onRoll, courses), rollIds),
    weaknesses: buildWeaknesses(latest),
    verbs: buildVerbRows(latest),
    totals: {
      attempts: onRoll.length,
      questions: new Set(latest.map((a) => a.promptId)).size,
      activeStudents: students.filter(
        (s) => s.lastAt && now - new Date(s.lastAt).getTime() < QUIET_DAYS * DAY_MS
      ).length,
      share: average(latest.map(shareOfAttempt)),
    },
  };
};
