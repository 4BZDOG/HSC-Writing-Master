import React, { useMemo, useState } from 'react';
import {
  questionText,
  type ClassAttempt,
  type ClassStudent,
  type QuestionPlace,
} from '../../utils/classRecords';
import { agreementSummary, describeGap, moderationQueue } from '../../utils/moderation';
import { HUB_BUTTON, HubCard, StatTile } from './hubUi';
import ModerateAnswer from './ModerateAnswer';

/** How many answers to list before "Show more". */
const PAGE = 8;

/**
 * Moderation: how far the AI's marks agree with the teacher's, and the answers
 * most worth checking next.
 */
const ModerationPanel: React.FC<{
  attempts: ClassAttempt[];
  students: ClassStudent[];
  places: Map<string, QuestionPlace>;
  onModerate: (attempt: ClassAttempt, mark: number | null, note: string) => void;
  onOpenStudent: (id: string) => void;
}> = ({ attempts, students, places, onModerate, onOpenStudent }) => {
  const [shown, setShown] = useState(PAGE);
  const summary = useMemo(() => agreementSummary(attempts, students), [attempts, students]);
  const queue = useMemo(() => moderationQueue(attempts, students), [attempts, students]);
  const done = useMemo(() => {
    const roll = new Map(students.map((s) => [s.id, s]));
    return attempts
      .filter((a) => a.moderation && roll.has(a.studentId))
      .sort((a, b) => (a.moderation!.at < b.moderation!.at ? 1 : -1))
      .map((attempt) => ({ attempt, student: roll.get(attempt.studentId)! }));
  }, [attempts, students]);

  const item = (attempt: ClassAttempt, student: ClassStudent, reasons: string[] = []) => (
    <li key={attempt.id} className="py-4 first:pt-0 last:pb-0 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={() => onOpenStudent(student.id)}
          className="font-semibold text-primary text-left underline-offset-2 can-hover:hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] rounded-lg"
        >
          {student.name}
        </button>
        <span className="font-mono text-sm font-bold tabular-nums text-primary whitespace-nowrap">
          AI mark {attempt.result.overallMark}/{attempt.totalMarks}
        </span>
      </div>
      <p className="text-sm text-secondary">{questionText(attempt, places)}</p>
      {reasons.length > 0 && <p className="t-label text-muted">{reasons.join(' · ')}</p>}
      <ModerateAnswer
        attempt={attempt}
        places={places}
        onSave={(mark, note) => onModerate(attempt, mark, note)}
      />
    </li>
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile
          label="Moderated"
          value={`${summary.moderated}/${summary.answers}`}
          sub="latest answers"
        />
        <StatTile label="Agreed with the AI" value={String(summary.agreed)} />
        <StatTile label="You lowered" value={String(summary.lowered)} />
        <StatTile label="You raised" value={String(summary.raised)} />
      </div>
      <p className="text-sm text-secondary">
        {describeGap(summary)} Your marks replace the AI’s in every class figure. Students see them
        once the app’s online accounts are set up.
      </p>

      <HubCard
        title="Check these next"
        note="Answers that reused AI wording first, then extended responses, newest first."
      >
        {queue.length === 0 ? (
          <p className="text-sm text-secondary">
            {summary.answers ? 'Every latest answer has your mark.' : 'No answers to moderate yet.'}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-slate-200 dark:divide-white/10">
              {queue.slice(0, shown).map((q) => item(q.attempt, q.student, q.reasons))}
            </ul>
            {queue.length > shown && (
              <button
                type="button"
                className={`${HUB_BUTTON} mt-4`}
                onClick={() => setShown((n) => n + PAGE)}
              >
                Show more ({queue.length - shown} left)
              </button>
            )}
          </>
        )}
      </HubCard>

      {done.length > 0 && (
        <HubCard title="Moderated" note="Newest first.">
          <ul className="divide-y divide-slate-200 dark:divide-white/10">
            {done.map((d) => item(d.attempt, d.student))}
          </ul>
        </HubCard>
      )}
    </div>
  );
};

export default ModerationPanel;
