import type { Course } from '../types';

/**
 * Saving the courses that changed, not the library.
 *
 * The library is one IndexedDB value of up to 38 MB, and the browser copies a value on the main
 * thread before it stores it. Writing all of it for each pause in typing froze the page for about
 * 0.1 s, and 0.6 s on a slow laptop, to record a few words in one course.
 *
 * So a save writes the full record only when it has to, and otherwise writes the courses that
 * differ from it to a second, small record. The library is the full record with those laid over
 * it. Both are stamped with the library's revision (`courses_rev`), which every write bumps: when
 * the small record's revision is not the library's, something has written the full record since,
 * and the small one is out of date and ignored.
 *
 * Which courses changed is read from their references. The library is immer state, so a course
 * nothing has touched is the same object it was when the full record was written.
 */

/** A course and its position in the library, which holds even if two courses share an id. */
interface ChangedCourse {
  at: number;
  course: Course;
}

/** What the small record holds. */
export interface CourseChanges {
  rev: number;
  changed: ChangedCourse[];
}

/** Past this many, or past half the library, the full record is written and the count restarts. */
const MAX_CHANGED = 4;

/**
 * The courses in `next` that `full` (what the full record holds) does not, or null when the full
 * record should be written: a course was added, removed or moved, or too many have changed.
 *
 * `already` is the positions the small record holds now. They are listed again even if a course is
 * back to what it was: another tab may have folded the small record into the full one since.
 */
export const changedCourses = (
  full: Course[],
  next: Course[],
  already: readonly number[] = []
): ChangedCourse[] | null => {
  if (full.length !== next.length) return null;
  const changed: ChangedCourse[] = [];
  for (let at = 0; at < next.length; at++) {
    if (next[at] === full[at] && !already.includes(at)) continue;
    if (next[at].id !== full[at].id) return null;
    changed.push({ at, course: next[at] });
    if (changed.length > MAX_CHANGED || changed.length * 2 > next.length) return null;
  }
  return changed;
};

/** The library: the full record, with the small one laid over it when it belongs to `rev`. */
export const withCourseChanges = (
  full: Course[],
  changes: CourseChanges | undefined,
  rev: unknown
): Course[] => {
  if (!changes || changes.rev !== rev || changes.changed.length === 0) return full;
  const next = [...full];
  for (const { at, course } of changes.changed) {
    if (next[at]?.id === course.id) next[at] = course;
  }
  return next;
};
