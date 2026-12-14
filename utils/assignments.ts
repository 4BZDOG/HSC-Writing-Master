/**
 * Assignments and completion tracking for a class.
 *
 * An assignment is a list of questions with an optional due date, kept on the
 * class record. A student has done a question once any of their answers to it
 * is in the class, from a work pack handed in before or after the assignment
 * was set. Pure: the Teacher hub stores the record.
 */
import {
  answeredOf,
  dueTime,
  latestAttempts,
  shareOfAttempt,
  type Assignment,
  type ClassAttempt,
  type ClassStudent,
} from './classRecords';

export type CompletionStatus = 'complete' | 'started' | 'not-started';

export interface StudentCompletion {
  student: ClassStudent;
  answered: number;
  status: CompletionStatus;
  /** True when the due date has passed and the work is not complete. */
  overdue: boolean;
  /** Mean share of the marks on the questions answered, latest attempt each. */
  share: number | null;
}

export interface AssignmentProgress {
  assignment: Assignment;
  rows: StudentCompletion[];
  complete: number;
  started: number;
  notStarted: number;
  overdue: number;
  /** True once the due date has passed. */
  pastDue: boolean;
}

export const assignmentProgress = (
  assignment: Assignment,
  students: ClassStudent[],
  attempts: ClassAttempt[],
  now: number
): AssignmentProgress => {
  const wanted = new Set(assignment.promptIds);
  const pastDue = assignment.dueOn ? now > dueTime(assignment.dueOn) : false;
  const rows = students
    .map((student) => {
      const mine = attempts.filter((a) => a.studentId === student.id && wanted.has(a.promptId));
      const answered = answeredOf(assignment, mine);
      const status: CompletionStatus =
        answered >= assignment.promptIds.length && answered > 0
          ? 'complete'
          : answered > 0
            ? 'started'
            : 'not-started';
      const shares = latestAttempts(mine).map(shareOfAttempt);
      return {
        student,
        answered,
        status,
        overdue: pastDue && status !== 'complete',
        share: shares.length ? shares.reduce((s, v) => s + v, 0) / shares.length : null,
      };
    })
    .sort((a, b) => {
      const order = { 'not-started': 0, started: 1, complete: 2 } as const;
      return order[a.status] - order[b.status] || a.student.name.localeCompare(b.student.name);
    });
  return {
    assignment,
    rows,
    complete: rows.filter((r) => r.status === 'complete').length,
    started: rows.filter((r) => r.status === 'started').length,
    notStarted: rows.filter((r) => r.status === 'not-started').length,
    overdue: rows.filter((r) => r.overdue).length,
    pastDue,
  };
};

/** A new assignment, or why it cannot be made yet. */
export const makeAssignment = (
  input: { title: string; promptIds: string[]; dueOn?: string },
  id: string,
  now: Date = new Date()
): { assignment: Assignment; error: null } | { assignment: null; error: string } => {
  const title = input.title.trim();
  const promptIds = [...new Set(input.promptIds)];
  if (!title) return { assignment: null, error: 'Give the assignment a name.' };
  if (!promptIds.length) return { assignment: null, error: 'Choose at least one question.' };
  if (input.dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueOn)) {
    return { assignment: null, error: 'The due date is not a date.' };
  }
  return {
    assignment: {
      id,
      title,
      promptIds,
      ...(input.dueOn ? { dueOn: input.dueOn } : {}),
      createdAt: now.toISOString(),
    },
    error: null,
  };
};

/** "Due Fri 19 Dec", "Due today" or "Was due Fri 19 Dec", in Australian style. */
export const describeDue = (dueOn: string | undefined, now: number): string => {
  if (!dueOn) return 'No due date';
  const end = dueTime(dueOn);
  const day = new Date(end).toLocaleDateString('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  if (now > end) return `Was due ${day}`;
  const today = new Date(now);
  const due = new Date(end);
  if (
    today.getFullYear() === due.getFullYear() &&
    today.getMonth() === due.getMonth() &&
    today.getDate() === due.getDate()
  ) {
    return 'Due today';
  }
  return `Due ${day}`;
};
