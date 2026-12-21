import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, X } from 'lucide-react';
import type { Course } from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { studentSubjects, type StudentSubjects } from '../services/studentSubjects';
import type { CourseAvailability } from '../utils/courseAvailability';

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

const availabilityLabel: Record<CourseAvailability, string> = {
  open: 'Available',
  purchased: 'Purchased',
  included: 'Included',
  locked: 'Unlock marking',
  'coming-soon': 'Coming soon',
};

const actionClass =
  'min-h-11 rounded-lg border border-[rgb(var(--color-border-secondary))] px-3 py-2 text-sm font-semibold hover:bg-surface-inset';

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

  return createPortal(
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-subjects-title"
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col rounded-2xl border border-[rgb(var(--color-border-secondary))] bg-surface shadow-lg"
      >
        <header className="flex items-start justify-between gap-4 px-5 pt-4">
          <div>
            <h2 id="student-subjects-title" className="text-xl font-bold">
              {selection ? 'My subjects' : 'Choose your HSC subjects'}
            </h2>
            <p className="mt-1 text-sm text-[rgb(var(--color-text-secondary))]">
              Add the subjects you study. You can browse questions and decide about paid marking
              later.
            </p>
            {needsSync && (
              <p role="status" className="mt-2 text-sm text-[rgb(var(--color-text-secondary))]">
                Your choices are saved on this device. Save subjects to sync them to your account.
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-surface-inset"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </header>

        <div className="px-5 pb-3 pt-4">
          <label htmlFor="student-subjects-search" className="sr-only">
            Search subjects
          </label>
          <input
            id="student-subjects-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search subjects"
            className="min-h-11 w-full rounded-lg border border-[rgb(var(--color-border-secondary))] bg-surface-inset px-3 text-sm"
          />
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 pb-3">
          {isLoading && (
            <p role="status" className="text-sm">
              Loading the subject library…
            </p>
          )}
          {catalogueError && (
            <p role="status" className="text-sm">
              Some subjects could not be loaded. Reopen this list to try again.
            </p>
          )}
          {!isLoading && visible.length === 0 && <p className="text-sm">No subjects found.</p>}
          {visible.map((course) => {
            const availability = availabilityOf(course);
            const checked = draft.ids.includes(course.id);
            return (
              <div
                key={course.id}
                className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-[rgb(var(--color-border-secondary))] px-3"
              >
                <label className="flex min-h-11 flex-1 items-center gap-3 py-2">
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
                  />
                  <span className="text-sm font-semibold">{course.name}</span>
                </label>
                {checked && selection && (
                  <button
                    type="button"
                    className={actionClass}
                    aria-label={`Open ${course.name}`}
                    onClick={() => onOpen(studentSubjects(draft.ids, primary), course.id)}
                  >
                    Open
                  </button>
                )}
                {availability === 'locked' && canBuy ? (
                  <button
                    type="button"
                    className={actionClass}
                    aria-label={`Unlock marking for ${course.name}`}
                    onClick={() =>
                      onUnlock(studentSubjects([...draft.ids, course.id], primary), course.id)
                    }
                  >
                    Unlock marking
                  </button>
                ) : (
                  <span className="text-sm text-[rgb(var(--color-text-secondary))]">
                    {availability === 'locked' ? 'Browse only' : availabilityLabel[availability]}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <footer className="flex flex-wrap items-end justify-between gap-3 border-t border-[rgb(var(--color-border-secondary))] p-4 sm:px-5">
          {chosen.length > 0 && (
            <label className="text-sm">
              <span className="mb-1 block">Starting subject</span>
              <select
                value={primary ?? ''}
                onChange={(event) => setDraft(studentSubjects(draft.ids, event.target.value))}
                className={`${actionClass} max-w-[15rem] bg-surface`}
              >
                {chosen.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={actionClass}
              onClick={selection ? onClose : () => onSave(studentSubjects([], null))}
            >
              {selection ? 'Cancel' : 'Choose later'}
            </button>
            <button
              type="button"
              disabled={isLoading || (!selection && chosen.length === 0)}
              onClick={() => onSave(studentSubjects(draft.ids, primary))}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <BookOpen className="size-4" aria-hidden="true" />
              {selection ? 'Save subjects' : 'Continue to writing'}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
};

export default StudentSubjectsModal;
