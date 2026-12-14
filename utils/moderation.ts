/**
 * Teacher moderation of AI marks.
 *
 * A teacher can set their own mark on any answer in a class. The AI's mark is
 * kept, so the hub can show how far the two agree; every class figure uses the
 * teacher's mark once there is one (see `markOf` in utils/classRecords.ts).
 *
 * Pure: the Teacher hub stores what these return.
 */
import type { PromptVerb } from '../types';
import { getBandForMark, getPromptTermInfo } from '../data/commandTerms';
import {
  latestAttempts,
  markOf,
  type ClassAttempt,
  type ClassStudent,
  type QuestionPlace,
} from './classRecords';

/** The band a mark sits in on this question, through the app's one band rule. */
export const bandOf = (
  attempt: ClassAttempt,
  mark: number,
  places: Map<string, QuestionPlace>
): number => {
  const prompt = places.get(attempt.promptId)?.prompt ?? {
    verb: attempt.verb as PromptVerb,
    totalMarks: attempt.totalMarks,
  };
  const tier = getPromptTermInfo(prompt).tier;
  return getBandForMark(mark, attempt.totalMarks, tier);
};

/**
 * Sets the teacher's mark, or takes it off with `mark: null`. A mark is rounded
 * to a whole number and kept within the question's total.
 */
export const moderate = (
  attempt: ClassAttempt,
  mark: number | null,
  note: string,
  by: string,
  now: Date = new Date()
): ClassAttempt => {
  if (mark === null || !Number.isFinite(mark)) {
    const { moderation: _gone, ...rest } = attempt;
    return rest;
  }
  const clean = Math.max(0, Math.min(attempt.totalMarks, Math.round(mark)));
  const trimmed = note.trim();
  return {
    ...attempt,
    moderation: {
      mark: clean,
      ...(trimmed ? { note: trimmed } : {}),
      by,
      at: now.toISOString(),
    },
  };
};

// ----------------------------------------------------------------------------
// What to check first
// ----------------------------------------------------------------------------

export interface QueueItem {
  attempt: ClassAttempt;
  student: ClassStudent;
  /** Why it is worth a look, most telling first. */
  reasons: string[];
}

/** Questions worth this many marks or more are checked before shorter ones. */
export const EXTENDED_MARKS = 7;

/**
 * Answers not yet moderated, the ones most worth a teacher's eye first: work that
 * leaned on AI wording, then extended responses, then the rest, newest first
 * within each. Only each student's latest attempt at a question is listed,
 * since that is the one the class figures use.
 */
export const moderationQueue = (
  attempts: ClassAttempt[],
  students: ClassStudent[]
): QueueItem[] => {
  const byId = new Map(students.map((s) => [s.id, s]));
  const score = (a: ClassAttempt) =>
    (a.assisted ? 2 : 0) + (a.totalMarks >= EXTENDED_MARKS ? 1 : 0);
  return latestAttempts(attempts)
    .filter((a) => !a.moderation && byId.has(a.studentId))
    .sort((a, b) => score(b) - score(a) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .map((attempt) => {
      const reasons: string[] = [];
      if (attempt.assisted) reasons.push('Reused wording from AI feedback');
      if (attempt.totalMarks >= EXTENDED_MARKS)
        reasons.push(`Extended response, ${attempt.totalMarks} marks`);
      return { attempt, student: byId.get(attempt.studentId)!, reasons };
    });
};

// ----------------------------------------------------------------------------
// How far the AI and the teacher agree
// ----------------------------------------------------------------------------

export interface AgreementSummary {
  /** Answers on the roll, each student's latest at each question. */
  answers: number;
  moderated: number;
  /** Moderated answers where the teacher's mark matched the AI's. */
  agreed: number;
  /** Where the teacher gave fewer marks than the AI. */
  lowered: number;
  /** Where the teacher gave more. */
  raised: number;
  /** Mean of AI mark minus teacher mark; above 0 means the AI was generous. */
  meanGap: number | null;
}

export const agreementSummary = (
  attempts: ClassAttempt[],
  students: ClassStudent[]
): AgreementSummary => {
  const roll = new Set(students.map((s) => s.id));
  const latest = latestAttempts(attempts.filter((a) => roll.has(a.studentId)));
  const moderated = latest.filter((a) => a.moderation);
  const gaps = moderated.map((a) => a.result.overallMark - markOf(a));
  return {
    answers: latest.length,
    moderated: moderated.length,
    agreed: gaps.filter((g) => g === 0).length,
    lowered: gaps.filter((g) => g > 0).length,
    raised: gaps.filter((g) => g < 0).length,
    meanGap: gaps.length ? gaps.reduce((sum, g) => sum + g, 0) / gaps.length : null,
  };
};

/** "The AI gave 0.6 marks more than you on average", or how it otherwise stands. */
export const describeGap = (summary: AgreementSummary): string => {
  if (summary.meanGap === null) return 'Moderate a few answers to see how the AI compares.';
  const gap = Math.abs(summary.meanGap);
  if (gap < 0.25) return 'The AI’s marks match yours closely.';
  const amount = `${gap.toFixed(1)} ${gap >= 0.95 && gap < 1.05 ? 'mark' : 'marks'}`;
  return summary.meanGap > 0
    ? `The AI gave ${amount} more than you on average.`
    : `The AI gave ${amount} fewer than you on average.`;
};
