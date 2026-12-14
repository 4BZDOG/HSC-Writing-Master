import React, { useMemo, useState } from 'react';
import { ArrowLeft, UserPlus, UserMinus } from 'lucide-react';
import {
  formatShare,
  markOf,
  questionText,
  type ClassAttempt,
  type QuestionPlace,
  type StudentSummary,
} from '../../utils/classRecords';
import { formatVerbLabel } from '../../utils/profileHistory';
import {
  FlagChip,
  HUB_BUTTON,
  HUB_INPUT,
  HubCard,
  Sparkline,
  StatTile,
  formatSince,
} from './hubUi';

/**
 * The roll: every student with their figures and flags, and one student's work
 * when a row is opened.
 */

export interface StudentsPanelProps {
  students: StudentSummary[];
  attempts: ClassAttempt[];
  places: Map<string, QuestionPlace>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onAddStudent: (name: string) => void;
  onRemoveStudent: (id: string) => void;
  /** Extra sections for the open student, from later features (revision advice, marks). */
  renderStudentExtras?: (summary: StudentSummary) => React.ReactNode;
  /** Extra controls on one answer, such as a teacher's mark. */
  renderAttemptExtras?: (attempt: ClassAttempt) => React.ReactNode;
}

const StudentDetail: React.FC<
  Omit<StudentsPanelProps, 'students' | 'selectedId' | 'onAddStudent'> & {
    summary: StudentSummary;
  }
> = ({
  summary,
  attempts,
  places,
  onSelect,
  onRemoveStudent,
  renderStudentExtras,
  renderAttemptExtras,
}) => {
  const mine = useMemo(
    () =>
      attempts
        .filter((a) => a.studentId === summary.student.id)
        .sort((a, b) => (a.at < b.at ? 1 : -1)),
    [attempts, summary.student.id]
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => onSelect(null)} className={HUB_BUTTON}>
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          All students
        </button>
        <button
          type="button"
          onClick={() => onRemoveStudent(summary.student.id)}
          className={HUB_BUTTON}
        >
          <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
          Remove from class
        </button>
      </div>
      <h3 className="t-display text-xl text-primary">{summary.student.name}</h3>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label="Average" value={formatShare(summary.share)} sub="latest answer to each" />
        <StatTile label="Answers" value={String(summary.attempts)} />
        <StatTile label="Questions" value={String(summary.questions)} />
        <StatTile label="Last answer" value={formatSince(summary.lastAt)} />
      </div>
      {summary.flags.length > 0 && (
        <HubCard title="Why this student is flagged">
          <ul className="space-y-2">
            {summary.flags.map((f) => (
              <li key={f.kind} className="flex flex-wrap items-center gap-2 text-sm text-secondary">
                <FlagChip flag={f} />
                {f.detail}
              </li>
            ))}
          </ul>
        </HubCard>
      )}
      {renderStudentExtras?.(summary)}
      <HubCard title="Marked answers" note="Newest first.">
        {mine.length === 0 ? (
          <p className="text-sm text-secondary">
            No work from this student yet. Ask them to save a work pack from the Stats tab of their
            profile and send it to you.
          </p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10">
            {mine.map((a) => (
              <li key={a.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-sm text-primary min-w-0">{questionText(a, places)}</span>
                  <span className="font-mono text-sm font-bold tabular-nums text-primary whitespace-nowrap">
                    {markOf(a)}/{a.totalMarks}
                    {a.moderation && (
                      <span className="ml-1.5 font-sans text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                        moderated
                      </span>
                    )}
                  </span>
                </div>
                <div className="t-label text-muted flex flex-wrap gap-x-3">
                  <span>{new Date(a.at).toLocaleDateString('en-AU')}</span>
                  <span>{formatVerbLabel(a.verb)}</span>
                  {!a.moderation && <span>Band {a.result.overallBand}</span>}
                  {a.attemptNumber > 1 && <span>Attempt {a.attemptNumber}</span>}
                  {a.assisted && <span>Leaned on AI wording</span>}
                </div>
                {renderAttemptExtras?.(a)}
              </li>
            ))}
          </ul>
        )}
      </HubCard>
    </div>
  );
};

const StudentsPanel: React.FC<StudentsPanelProps> = (props) => {
  const { students, selectedId, onSelect, onAddStudent } = props;
  const [name, setName] = useState('');
  const selected = students.find((s) => s.student.id === selectedId);
  if (selected) return <StudentDetail {...props} summary={selected} />;

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAddStudent(name.trim());
    setName('');
  };

  return (
    <HubCard
      title="Students"
      note="Open a student to see their answers. Students join the roll when you add their first work pack, or you can add them by name now."
      action={
        <form onSubmit={add} className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="hub-add-student">
            Student name
          </label>
          <input
            id="hub-add-student"
            className={`${HUB_INPUT} w-44`}
            placeholder="Student name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className={HUB_BUTTON} disabled={!name.trim()}>
            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
            Add
          </button>
        </form>
      }
    >
      {students.length === 0 ? (
        <p className="text-sm text-secondary">Nobody is on the roll yet.</p>
      ) : (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-sm">
            <thead>
              <tr className="t-label text-muted text-left">
                <th className="font-semibold px-1 py-2">Student</th>
                <th className="font-semibold px-1 py-2 text-right">Average</th>
                <th className="font-semibold px-1 py-2 text-right">Answers</th>
                <th className="font-semibold px-1 py-2">Trend</th>
                <th className="font-semibold px-1 py-2">Last answer</th>
                <th className="font-semibold px-1 py-2">Flags</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.student.id} className="border-t border-slate-200 dark:border-white/10">
                  <td className="px-1 py-2">
                    <button
                      type="button"
                      onClick={() => onSelect(s.student.id)}
                      className="font-semibold text-primary text-left underline-offset-2 can-hover:hover:underline min-h-11 sm:min-h-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] rounded-lg"
                    >
                      {s.student.name}
                    </button>
                  </td>
                  <td className="px-1 py-2 text-right font-mono font-bold tabular-nums text-primary">
                    {formatShare(s.share)}
                  </td>
                  <td className="px-1 py-2 text-right tabular-nums text-secondary">{s.attempts}</td>
                  <td className="px-1 py-2">
                    <Sparkline values={s.trend} label={`${s.student.name}'s marks over time`} />
                  </td>
                  <td className="px-1 py-2 text-secondary whitespace-nowrap">
                    {formatSince(s.lastAt)}
                  </td>
                  <td className="px-1 py-2">
                    <span className="flex flex-wrap gap-1">
                      {s.flags.map((f) => (
                        <FlagChip key={f.kind} flag={f} />
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </HubCard>
  );
};

export default StudentsPanel;
