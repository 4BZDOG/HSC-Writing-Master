import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardList, Copy, Plus, Trash2 } from 'lucide-react';
import type { Course } from '../../types';
import {
  formatShare,
  type Assignment,
  type ClassAttempt,
  type ClassStudent,
} from '../../utils/classRecords';
import {
  assignmentProgress,
  describeDue,
  type AssignmentProgress,
  type StudentCompletion,
} from '../../utils/assignments';
import { formatVerbLabel } from '../../utils/profileHistory';
import {
  HUB_BUTTON,
  HUB_CARD,
  HUB_DANGER,
  HUB_INPUT,
  HUB_PRIMARY,
  HUB_SELECT,
  HubCard,
} from './hubUi';

/**
 * Assignments: set a group of questions with a due date, and see who has done
 * them. Completion is read from the work packs students hand in.
 */

export interface AssignmentDraft {
  title: string;
  promptIds: string[];
  dueOn?: string;
}

interface TopicChoice {
  key: string;
  label: string;
  questions: { id: string; question: string; verb: string; totalMarks: number; dotPoint: string }[];
}

const topicChoices = (courses: Course[]): TopicChoice[] =>
  courses
    .flatMap((course) =>
      (course.topics ?? []).map((topic) => ({
        key: `${course.id}/${topic.id}`,
        label: courses.length > 1 ? `${course.name} · ${topic.name}` : topic.name,
        questions: (topic.subTopics ?? []).flatMap((sub) =>
          (sub.dotPoints ?? []).flatMap((dot) =>
            (dot.prompts ?? [])
              .filter((p) => (p.totalMarks ?? 0) > 0)
              .map((p) => ({
                id: p.id,
                question: p.question,
                verb: p.verb,
                totalMarks: p.totalMarks,
                dotPoint: dot.description,
              }))
          )
        ),
      }))
    )
    .filter((t) => t.questions.length > 0);

const STATUS_TONE: Record<StudentCompletion['status'], string> = {
  complete:
    'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-200',
  started:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200',
  'not-started':
    'border-slate-300 bg-slate-50 text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-300',
};

const statusLabel = (row: StudentCompletion, total: number) =>
  row.status === 'complete'
    ? 'Complete'
    : row.status === 'started'
      ? `${row.answered} of ${total} done`
      : 'Not started';

const NewAssignment: React.FC<{
  courses: Course[];
  onCreate: (draft: AssignmentDraft) => string | null;
  onCancel: () => void;
}> = ({ courses, onCreate, onCancel }) => {
  const topics = useMemo(() => topicChoices(courses), [courses]);
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [topicKey, setTopicKey] = useState(topics[0]?.key ?? '');
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const topic = topics.find((t) => t.key === topicKey);

  const toggle = (id: string) =>
    setChosen((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(onCreate({ title, promptIds: chosen, dueOn: dueOn || undefined }));
  };

  return (
    <form onSubmit={submit} className={`${HUB_CARD} space-y-3`}>
      <h3 className="t-display text-base text-primary">New assignment</h3>
      <div className="flex flex-col sm:flex-row gap-2">
        <label className="sr-only" htmlFor="hub-assign-title">
          Assignment name
        </label>
        <input
          id="hub-assign-title"
          className={`${HUB_INPUT} flex-1`}
          placeholder="Assignment name, for example Week 6 homework"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <label className="sr-only" htmlFor="hub-assign-due">
          Due date
        </label>
        <input
          id="hub-assign-due"
          type="date"
          className={HUB_INPUT}
          value={dueOn}
          onChange={(e) => setDueOn(e.target.value)}
        />
      </div>
      {topics.length === 0 ? (
        <p className="text-sm text-secondary">
          There are no marked questions in this class’s courses.
        </p>
      ) : (
        <>
          <label className="sr-only" htmlFor="hub-assign-topic">
            Topic
          </label>
          <select
            id="hub-assign-topic"
            className={`${HUB_SELECT} w-full`}
            value={topicKey}
            onChange={(e) => setTopicKey(e.target.value)}
          >
            {topics.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
          <fieldset className="max-h-72 overflow-y-auto custom-scrollbar rounded-lg border border-slate-200 dark:border-white/10 divide-y divide-slate-200 dark:divide-white/10">
            <legend className="sr-only">Questions in this topic</legend>
            {topic?.questions.map((q) => (
              <label
                key={q.id}
                className="flex items-start gap-3 px-3 py-2.5 cursor-pointer can-hover:hover:bg-slate-50 dark:can-hover:hover:bg-white/5"
              >
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0"
                  checked={chosen.includes(q.id)}
                  onChange={() => toggle(q.id)}
                />
                <span className="min-w-0 text-sm">
                  <span className="text-primary">{q.question}</span>
                  <span className="block t-label text-muted mt-0.5">
                    {formatVerbLabel(q.verb)} · {q.totalMarks} marks · {q.dotPoint}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </>
      )}
      <p className="text-xs text-secondary">
        {chosen.length === 1 ? '1 question chosen' : `${chosen.length} questions chosen`}. You can
        choose questions from more than one topic.
      </p>
      {error && (
        <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={HUB_PRIMARY}>
          Set assignment
        </button>
        <button type="button" className={HUB_BUTTON} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
};

const AssignmentCard: React.FC<{
  progress: AssignmentProgress;
  questionOf: (id: string) => string;
  now: number;
  onDelete: () => void;
  onCopy: (text: string) => void;
  onOpenStudent: (id: string) => void;
}> = ({ progress, questionOf, now, onDelete, onCopy, onOpenStudent }) => {
  const { assignment, rows } = progress;
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Delete and Keep it swap places in the same spot. Without moving focus, a
  // keyboard user who pressed Delete lost their place: the button they pressed
  // was removed and focus fell back to the top of the page. Keep it takes focus
  // when the question opens (the safe answer), and Delete takes it back on cancel.
  const deleteButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const returnFocusToDelete = useRef(false);
  useEffect(() => {
    if (confirming) {
      keepButton.current?.focus();
    } else if (returnFocusToDelete.current) {
      returnFocusToDelete.current = false;
      deleteButton.current?.focus();
    }
  }, [confirming]);
  const total = assignment.promptIds.length;
  const roll = rows.length;
  const pct = roll ? Math.round((progress.complete / roll) * 100) : 0;
  const due = describeDue(assignment.dueOn, now);

  const copyText = [
    `${assignment.title}${assignment.dueOn ? ` (${due.toLowerCase()})` : ''}`,
    'Answer these in Band 6 Writing, then save a work pack from your profile’s Stats tab and send it to me:',
    ...assignment.promptIds.map((id, i) => `${i + 1}. ${questionOf(id)}`),
  ].join('\n');

  return (
    <HubCard
      title={assignment.title}
      note={`${due} · ${total === 1 ? '1 question' : `${total} questions`}`}
      action={
        <div className="flex flex-wrap gap-2">
          <button type="button" className={HUB_BUTTON} onClick={() => onCopy(copyText)}>
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            Copy for students
          </button>
          {confirming ? (
            <>
              <button type="button" className={HUB_DANGER} onClick={onDelete}>
                Confirm delete
              </button>
              <button
                ref={keepButton}
                type="button"
                className={HUB_BUTTON}
                onClick={() => {
                  returnFocusToDelete.current = true;
                  setConfirming(false);
                }}
              >
                Keep it
              </button>
            </>
          ) : (
            <button
              ref={deleteButton}
              type="button"
              className={HUB_BUTTON}
              onClick={() => setConfirming(true)}
              aria-label={`Delete ${assignment.title}`}
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Delete
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <div className="flex-1 h-2 rounded-full overflow-hidden bg-slate-200 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-emerald-700 dark:bg-emerald-400"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-sm font-semibold tabular-nums text-primary whitespace-nowrap">
            {progress.complete} of {roll} complete
          </span>
        </div>
        <p className="text-xs text-secondary">
          {progress.started} started · {progress.notStarted} not started
          {progress.pastDue && progress.overdue > 0 && ` · ${progress.overdue} overdue`}
        </p>
        <button
          type="button"
          className={HUB_BUTTON}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Hide students' : 'Show students'}
        </button>
        {open && (
          <ul className="divide-y divide-slate-200 dark:divide-white/10">
            {rows.map((row) => (
              <li
                key={row.student.id}
                className="py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
              >
                <button
                  type="button"
                  onClick={() => onOpenStudent(row.student.id)}
                  className="text-sm font-semibold text-primary text-left underline-offset-2 can-hover:hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] rounded-lg"
                >
                  {row.student.name}
                </button>
                <span className="flex items-center gap-2">
                  {row.share != null && (
                    <span className="font-mono text-xs tabular-nums text-secondary">
                      {formatShare(row.share)}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[row.status]}`}
                  >
                    {statusLabel(row, total)}
                    {row.overdue && ' · overdue'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </HubCard>
  );
};

const AssignmentsPanel: React.FC<{
  assignments: Assignment[];
  students: ClassStudent[];
  attempts: ClassAttempt[];
  courses: Course[];
  questionOf: (id: string) => string;
  now: number;
  onCreate: (draft: AssignmentDraft) => string | null;
  onDelete: (id: string) => void;
  onCopy: (text: string) => void;
  onOpenStudent: (id: string) => void;
}> = ({
  assignments,
  students,
  attempts,
  courses,
  questionOf,
  now,
  onCreate,
  onDelete,
  onCopy,
  onOpenStudent,
}) => {
  const [creating, setCreating] = useState(false);
  const progress = useMemo(
    () => assignments.map((a) => assignmentProgress(a, students, attempts, now)),
    [assignments, students, attempts, now]
  );

  return (
    <div className="space-y-5">
      {creating ? (
        <NewAssignment
          courses={courses}
          onCancel={() => setCreating(false)}
          onCreate={(draft) => {
            const error = onCreate(draft);
            if (!error) setCreating(false);
            return error;
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-secondary max-w-xl">
            Set questions with a due date, then copy the list to your students. An answer counts
            once it arrives in a work pack.
          </p>
          <button type="button" className={HUB_PRIMARY} onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Set an assignment
          </button>
        </div>
      )}

      {progress.length === 0 && !creating ? (
        <div className={`${HUB_CARD} flex items-center gap-3 text-sm text-secondary`}>
          <ClipboardList className="w-5 h-5 shrink-0" aria-hidden="true" />
          No assignments yet.
        </div>
      ) : (
        progress.map((p) => (
          <AssignmentCard
            key={p.assignment.id}
            progress={p}
            questionOf={questionOf}
            now={now}
            onDelete={() => onDelete(p.assignment.id)}
            onCopy={onCopy}
            onOpenStudent={onOpenStudent}
          />
        ))
      )}
    </div>
  );
};

export default AssignmentsPanel;
