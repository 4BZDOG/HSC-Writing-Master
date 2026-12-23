import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BookOpen, Check, Lock, Search, X } from 'lucide-react';
import type { Course } from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { studentSubjects, type StudentSubjects } from '../services/studentSubjects';
import type { CourseAvailability } from '../utils/courseAvailability';
import {
  CREATOR_BACKDROP,
  CREATOR_BODY,
  CREATOR_CLOSE,
  CREATOR_FOOTER,
  CREATOR_HEADER,
  CREATOR_ICON_TILE,
  CREATOR_INPUT,
  CREATOR_PRIMARY_BUTTON,
  CREATOR_SECONDARY_BUTTON,
  CREATOR_SELECT,
  CREATOR_SHELL,
  creatorChoice,
} from '../utils/creatorChrome';

interface StudentSubjectsModalProps {
  subjects: readonly Course[];
  selection: StudentSubjects | null;
  isLoading: boolean;
  catalogueError: boolean;
  needsSync: boolean;
  canBuy: boolean;
  availabilityOf: (course: Course) => CourseAvailability;
  onClose: () => void;
  onSave: (selection: StudentSubjects) => void;
  onOpen: (selection: StudentSubjects, courseId: string) => void;
  onUnlock: (selection: StudentSubjects, courseId: string) => void;
}

/** What a subject's row says when there is nothing to press. An open subject says
 *  nothing: every row reading "Available" told the reader only that rows exist. */
const availabilityLabel: Record<CourseAvailability, string | null> = {
  open: null,
  purchased: 'Purchased',
  included: 'Included',
  locked: 'Browse only',
  'coming-soon': 'Coming soon',
};

/** A row's own action. Quiet, because a list can hold twenty of them and the thing to
 *  do here is tick the subjects. */
const ROW_ACTION =
  't-label inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-[rgb(var(--color-text-secondary))] hover:bg-surface-light hover:text-[rgb(var(--color-text-primary))] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

const StudentSubjectsModal = ({
  subjects,
  selection,
  isLoading,
  catalogueError,
  needsSync,
  canBuy,
  availabilityOf,
  onClose,
  onSave,
  onOpen,
  onUnlock,
}: StudentSubjectsModalProps) => {
  const [draft, setDraft] = useState(() => selection ?? studentSubjects([], null));
  // Fixed when the dialog opens, so ticking a subject does not move its row away from
  // under the pointer.
  const [savedIds] = useState(() => new Set(selection?.ids));
  const [query, setQuery] = useState('');
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  useEscapeKey(true, onClose);
  useScrollLock(true);
  const visible = subjects.filter((course) =>
    course.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const chosen = subjects.filter((course) => draft.ids.includes(course.id));
  const primary = studentSubjects(
    chosen.map((course) => course.id),
    draft.primaryId
  ).primaryId;

  const mine = visible.filter((course) => savedIds.has(course.id));
  const rest = visible.filter((course) => !savedIds.has(course.id));
  const groups = [
    { id: 'mine', title: 'Your subjects', courses: mine },
    {
      id: 'more',
      title: mine.length > 0 ? 'Add more' : null,
      courses: rest.filter((course) => availabilityOf(course) !== 'coming-soon'),
    },
    {
      id: 'soon',
      title: 'Coming soon',
      courses: rest.filter((course) => availabilityOf(course) === 'coming-soon'),
    },
  ].filter((group) => group.courses.length > 0);

  const row = (course: Course, groupId: string) => {
    const availability = availabilityOf(course);
    const checked = draft.ids.includes(course.id);
    // The "Coming soon" group's heading already says it.
    const status = groupId === 'soon' ? null : availabilityLabel[availability];
    return (
      <li
        key={course.id}
        className={`${creatorChoice(checked)} flex flex-wrap items-center justify-between gap-x-1 pl-4 pr-1.5`}
      >
        <label className="flex min-h-[3.25rem] min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 has-[:disabled]:cursor-not-allowed">
          <input
            type="checkbox"
            checked={checked}
            disabled={availability === 'coming-soon'}
            onChange={() =>
              setDraft((current) =>
                studentSubjects(
                  checked
                    ? current.ids.filter((id) => id !== course.id)
                    : [...current.ids, course.id],
                  current.primaryId
                )
              )
            }
            className="w-4 h-4 shrink-0 accent-indigo-500 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <span className="min-w-0 text-sm font-semibold text-[rgb(var(--color-text-primary))]">
            {course.name}
          </span>
        </label>
        {checked && selection && (
          <button
            type="button"
            className={ROW_ACTION}
            aria-label={`Open ${course.name}`}
            onClick={() => onOpen(studentSubjects(draft.ids, primary), course.id)}
          >
            Open
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
        {availability === 'locked' && canBuy ? (
          <button
            type="button"
            className={ROW_ACTION}
            aria-label={`Unlock marking for ${course.name}`}
            title={checked ? undefined : 'Unlock marking'}
            onClick={() => onUnlock(studentSubjects([...draft.ids, course.id], primary), course.id)}
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            {/* The words only on a ticked subject. On every row they were the loudest
                thing in a list whose job is ticking. */}
            {checked && 'Unlock marking'}
          </button>
        ) : (
          status && (
            <span className="t-label inline-flex items-center gap-1.5 px-3 text-[rgb(var(--color-text-secondary))]">
              {(availability === 'purchased' || availability === 'included') && (
                <Check
                  className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400"
                  aria-hidden="true"
                />
              )}
              {/* A single text node, so the label is found and read as one phrase. */}
              <span>{status}</span>
            </span>
          )
        )}
      </li>
    );
  };

  return createPortal(
    <div className={CREATOR_BACKDROP}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-subjects-title"
        className={`${CREATOR_SHELL} max-w-4xl`}
      >
        <header className={CREATOR_HEADER}>
          <div className={CREATOR_ICON_TILE}>
            <BookOpen className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            {/* Sentence case, like the agreement and the quick start that follow it: a
                new student meets all three in a row, so they share one title voice. */}
            <h2
              id="student-subjects-title"
              className="text-xl sm:text-2xl font-black tracking-tighter leading-tight text-[rgb(var(--color-text-primary))]"
            >
              {selection ? 'My subjects' : 'Choose your HSC subjects'}
            </h2>
            <p className="mt-2 text-sm text-[rgb(var(--color-text-secondary))]">
              {canBuy
                ? 'Tick the subjects you study. Reading and writing are free, and you can unlock marking later.'
                : 'Tick the subjects you study. You can change them at any time.'}
            </p>
            {needsSync && (
              <p role="status" className="mt-1 text-sm text-amber-800 dark:text-amber-300">
                Your choices are saved on this device. Save subjects to sync them to your account.
              </p>
            )}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className={CREATOR_CLOSE}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        <div className="relative flex-shrink-0 px-5 pb-3 pt-5 sm:px-6">
          <label htmlFor="student-subjects-search" className="sr-only">
            Search subjects
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[rgb(var(--color-text-muted))]"
              aria-hidden="true"
            />
            <input
              id="student-subjects-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search subjects"
              className={`${CREATOR_INPUT} pl-11`}
            />
          </div>
        </div>

        <div className={`${CREATOR_BODY} min-h-0 space-y-5 pt-1 sm:pt-1`}>
          {isLoading && (
            <p role="status" className="text-sm text-[rgb(var(--color-text-secondary))]">
              Loading the subject library…
            </p>
          )}
          {catalogueError && (
            <p role="status" className="text-sm text-amber-800 dark:text-amber-300">
              Some subjects could not be loaded. Reopen this list to try again.
            </p>
          )}
          {!isLoading && visible.length === 0 && (
            <p className="py-6 text-center text-sm text-[rgb(var(--color-text-secondary))]">
              {query.trim()
                ? `No subject matches “${query.trim()}”. Check the spelling or clear the search.`
                : 'No subjects found.'}
            </p>
          )}
          {groups.map(({ id, title, courses }) => (
            <section key={id} aria-labelledby={title ? `student-subjects-${id}` : undefined}>
              {title && (
                <h3
                  id={`student-subjects-${id}`}
                  className="t-label mb-2 text-[rgb(var(--color-text-muted))]"
                >
                  {title}
                </h3>
              )}
              {/* One column for the student's own subjects, which carry two actions a row;
                  two for the rest, so the catalogue is seen without a long scroll. */}
              <ul className={`grid gap-2 ${id === 'mine' ? '' : 'md:grid-cols-2'}`}>
                {courses.map((course) => row(course, id))}
              </ul>
            </section>
          ))}
        </div>

        <footer className={CREATOR_FOOTER}>
          {chosen.length > 0 && (
            <label className="flex flex-col gap-1.5 sm:mr-auto sm:flex-row sm:items-center sm:gap-3">
              <span className="t-label whitespace-nowrap text-[rgb(var(--color-text-secondary))]">
                Starting subject
              </span>
              <select
                value={primary ?? ''}
                onChange={(event) => setDraft(studentSubjects(draft.ids, event.target.value))}
                className={`${CREATOR_SELECT} sm:w-64 sm:py-2 font-semibold`}
              >
                {chosen.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className={CREATOR_SECONDARY_BUTTON}
            onClick={selection ? onClose : () => onSave(studentSubjects([], null))}
          >
            {selection ? 'Cancel' : 'Choose later'}
          </button>
          <button
            type="button"
            disabled={isLoading || (!selection && chosen.length === 0)}
            onClick={() => onSave(studentSubjects(draft.ids, primary))}
            className={CREATOR_PRIMARY_BUTTON}
          >
            {selection ? 'Save subjects' : 'Continue to writing'}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
};

export default StudentSubjectsModal;
