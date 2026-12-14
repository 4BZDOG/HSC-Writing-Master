import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  formatShare,
  needingHelp,
  type ClassOverview,
  type CoverageRow,
  type CoverageTopic,
} from '../../utils/classRecords';
import { FlagChip, HubCard, ShareBar, StatTile } from './hubUi';

/**
 * The class at a glance: who needs help, the habits costing the class marks, how
 * it goes on each command verb, and how much of the syllabus it has covered.
 */

const studentsLabel = (n: number) => `${n} ${n === 1 ? 'student' : 'students'}`;

const Reach: React.FC<{ row: CoverageRow; roll: number }> = ({ row, roll }) => (
  <span className="t-label tabular-nums text-muted whitespace-nowrap">
    {row.attempted}/{row.questions} questions · {row.students}/{roll} students
  </span>
);

const TopicRow: React.FC<{ topic: CoverageTopic; roll: number }> = ({ topic, roll }) => {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-b border-slate-200 dark:border-white/10 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full grid grid-cols-[1fr_auto] sm:grid-cols-[minmax(0,1fr)_auto_140px] items-center gap-x-4 gap-y-1 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] rounded-lg"
      >
        <span className="flex items-start gap-1.5 min-w-0">
          {open ? (
            <ChevronDown className="w-4 h-4 mt-0.5 shrink-0 text-muted" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-4 h-4 mt-0.5 shrink-0 text-muted" aria-hidden="true" />
          )}
          <span className="text-sm font-semibold text-primary">{topic.label}</span>
        </span>
        <Reach row={topic} roll={roll} />
        <span className="col-span-2 sm:col-span-1">
          <ShareBar share={topic.share} label={`Class average for ${topic.label}`} />
        </span>
      </button>
      {open && (
        <ul className="pl-6 pb-3 space-y-2">
          {topic.dotPoints.map((dot) => (
            <li
              key={dot.key}
              className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_140px] items-center gap-x-4 gap-y-1"
            >
              <span className="text-xs leading-snug text-secondary">
                {dot.attempted === 0 && (
                  <span className="mr-1.5 inline-block rounded-full border border-amber-300 dark:border-amber-400/30 px-1.5 text-[10px] font-bold text-amber-900 dark:text-amber-200">
                    Not yet practised
                  </span>
                )}
                {dot.label}
              </span>
              <Reach row={dot} roll={roll} />
              <ShareBar share={dot.share} label="Class average for this dot point" />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
};

const OverviewPanel: React.FC<{
  overview: ClassOverview;
  roll: number;
  onOpenStudent: (studentId: string) => void;
}> = ({ overview, roll, onOpenStudent }) => {
  const { totals, coverage, weaknesses, verbs } = overview;
  const flagged = needingHelp(overview.students);
  const covered = coverage.dotPoints - coverage.untouched;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile
          label="Class average"
          value={formatShare(totals.share)}
          sub="of the marks, latest answer to each question"
        />
        <StatTile
          label="Answers marked"
          value={String(totals.attempts)}
          sub={`${totals.questions} different questions`}
        />
        <StatTile
          label="Active"
          value={`${totals.activeStudents}/${roll}`}
          sub="students who answered in the last 14 days"
        />
        <StatTile
          label="Syllabus covered"
          value={coverage.dotPoints ? `${covered}/${coverage.dotPoints}` : '–'}
          sub="dot points with at least one answer"
        />
      </div>

      <HubCard
        title="Students who may need help"
        note="Low or falling marks first, then work leaning on AI wording, then students who have gone quiet."
      >
        {flagged.length === 0 ? (
          <p className="text-sm text-secondary">
            Nobody is flagged right now. Every student with work in has steady marks and recent
            answers.
          </p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10">
            {flagged.slice(0, 8).map((s) => (
              <li key={s.student.id} className="py-2.5 first:pt-0 last:pb-0">
                <button
                  type="button"
                  onClick={() => onOpenStudent(s.student.id)}
                  className="w-full text-left flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))]"
                >
                  <span className="text-sm font-semibold text-primary underline-offset-2 can-hover:hover:underline">
                    {s.student.name}
                  </span>
                  <span className="t-label tabular-nums text-muted">
                    {formatShare(s.share)} average
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {s.flags.map((f) => (
                      <FlagChip key={f.kind} flag={f} />
                    ))}
                  </span>
                  <span className="basis-full text-xs text-secondary">
                    {s.flags.map((f) => f.detail).join(' ')}
                  </span>
                </button>
              </li>
            ))}
            {flagged.length > 8 && (
              <li className="pt-2.5 text-xs text-secondary">
                {flagged.length - 8} more in the Students tab.
              </li>
            )}
          </ul>
        )}
      </HubCard>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <HubCard
          title="Common weaknesses"
          note="Marking criteria the class lost marks on, grouped by what they ask for. Most widespread first."
        >
          {weaknesses.length === 0 ? (
            <p className="text-sm text-secondary">
              No pattern yet. This fills in as marked answers come in.
            </p>
          ) : (
            <ol className="space-y-3">
              {weaknesses.slice(0, 5).map((w) => (
                <li key={w.key}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-sm font-semibold text-primary">{w.label}</span>
                    <span className="t-label tabular-nums text-muted">
                      {studentsLabel(w.students)} · {w.marksLost} marks lost
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-secondary mt-0.5">
                    Teach next: {w.advice}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </HubCard>

        <HubCard
          title="By command verb"
          note="Average share of the marks on each verb, weakest first."
        >
          {verbs.length === 0 ? (
            <p className="text-sm text-secondary">No marked answers yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {verbs.map((v) => (
                <li
                  key={v.key}
                  className="grid grid-cols-[minmax(0,1fr)_140px] items-center gap-x-3 gap-y-0.5"
                >
                  <span className="min-w-0">
                    <span className="text-sm font-semibold text-primary">{v.label}</span>
                    <span className="block t-label tabular-nums text-muted">
                      {v.answers} answers · {studentsLabel(v.students)}
                    </span>
                  </span>
                  <ShareBar share={v.share} label={`Class average for ${v.label}`} />
                </li>
              ))}
            </ul>
          )}
        </HubCard>
      </div>

      <HubCard
        title="Syllabus coverage"
        note={
          coverage.dotPoints
            ? `${coverage.untouched} of ${coverage.dotPoints} dot points have no answers yet. Open a topic to see its dot points.`
            : 'Choose the course this class studies to see its coverage.'
        }
      >
        {coverage.topics.length === 0 ? (
          <p className="text-sm text-secondary">
            No course is linked to this class, and none of its work matches a course in your
            library.
          </p>
        ) : (
          <ul>
            {coverage.topics.map((t) => (
              <TopicRow key={t.key} topic={t} roll={roll} />
            ))}
          </ul>
        )}
        {coverage.other && (
          <p className="text-xs text-secondary mt-3">
            Also {coverage.other.attempted} questions outside these courses, answered by{' '}
            {studentsLabel(coverage.other.students)}.
          </p>
        )}
      </HubCard>

      {coverage.outcomes.length > 0 && (
        <HubCard
          title="Syllabus outcomes"
          note="How the class goes on the questions linked to each outcome."
        >
          <ul className="space-y-2.5">
            {coverage.outcomes.map((o) => (
              <li
                key={o.key}
                className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_140px] items-center gap-x-4 gap-y-1"
              >
                <span className="min-w-0 text-xs leading-snug text-secondary">
                  <span className="font-mono font-bold text-primary mr-1.5">{o.label}</span>
                  {o.detail}
                </span>
                <Reach row={o} roll={roll} />
                <ShareBar share={o.share} label={`Class average for outcome ${o.label}`} />
              </li>
            ))}
          </ul>
        </HubCard>
      )}
    </div>
  );
};

export default OverviewPanel;
