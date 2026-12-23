import React, { useEffect, useId, useMemo, useState } from 'react';
import type { Course } from '../types';
import { listAllAttempts, subscribeJournal, type JournalAttempt } from '../services/attemptJournal';
import {
  buildDashboard,
  pct,
  REVISE_BELOW,
  type AttemptSummary,
  type PerformanceRow,
  type StudentDashboard as Dashboard,
  type TrendPoint,
} from '../utils/studentDashboard';
import { formatAttemptWhen, formatVerbLabel } from '../utils/profileHistory';
import { marksLabel } from '../utils/marksLabel';
import { PROFILE_CARD, PROFILE_SECTION_TITLE } from './ProfileCharts';
import AssistanceBadge from './feedback/AssistanceBadge';
import { Send } from 'lucide-react';
import { buildWorkPack, workPackFileName, type WorkPackStudent } from '../utils/workPack';
import { saveTextFile } from '../utils/saveFile';

/**
 * The student's own progress dashboard, built from every attempt marked on this
 * device: how they are going by syllabus outcome, by command verb and by question
 * value, the habits that keep costing marks, what to revise next, their recent
 * and best answers, and how their standing has moved over time.
 *
 * It reads the attempt journal, which keeps each attempt's full marking, so it
 * works without an online account and can see things the server history cannot,
 * such as which criteria were missed and whether a draft leaned on AI wording.
 */

export interface StudentDashboardProps {
  /** Every attempt in the journal for this student, from `useJournalAttempts`. */
  attempts: JournalAttempt[];
  courses: Course[];
  /** Who the work belongs to. When given, the dashboard offers to save a work pack. */
  student?: WorkPackStudent;
}

export const useJournalAttempts = (owner: string, enabled = true): JournalAttempt[] | null => {
  const [attempts, setAttempts] = useState<JournalAttempt[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () =>
      listAllAttempts(owner).then(
        (rows) => !cancelled && setAttempts(rows),
        () => !cancelled && setAttempts([])
      );
    load();
    const unsubscribe = subscribeJournal((changed) => {
      if (changed === owner) load();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [owner, enabled]);
  return attempts;
};

const Card: React.FC<{
  title: string;
  note?: string;
  children: React.ReactNode;
  className?: string;
}> = ({ title, note, children, className = '' }) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${PROFILE_CARD} ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-4">
        <h3 id={id} className={PROFILE_SECTION_TITLE}>
          {title}
        </h3>
        {note && <p className="t-label text-muted">{note}</p>}
      </div>
      {children}
    </section>
  );
};

const ShareRow: React.FC<{ row: PerformanceRow }> = ({ row }) => {
  const weak = row.share < REVISE_BELOW;
  return (
    <li className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0">
          <span className="t-label font-semibold text-primary">{row.label}</span>
          {row.detail && (
            <span className="block text-xs leading-snug text-secondary mt-0.5">{row.detail}</span>
          )}
        </span>
        <span className="flex items-baseline gap-2 whitespace-nowrap">
          <span className="font-mono text-sm font-bold tabular-nums text-primary">
            {pct(row.share)}
          </span>
          <span className="t-label tabular-nums text-muted">
            {row.marks}/{row.available} · {row.questions}{' '}
            {row.questions === 1 ? 'question' : 'questions'}
          </span>
        </span>
      </div>
      <div className="mt-1.5 h-2.5 rounded-full overflow-hidden bg-slate-200 dark:bg-white/10">
        <div
          className={`grow-x h-full rounded-full ${weak ? 'bg-amber-600 dark:bg-amber-400' : 'bg-emerald-700 dark:bg-emerald-400'}`}
          style={{ width: `${Math.max(2, Math.round(row.share * 100))}%` }}
        />
      </div>
    </li>
  );
};

const ShareTable: React.FC<{ rows: PerformanceRow[]; label: string; empty: string }> = ({
  rows,
  label,
  empty,
}) =>
  rows.length === 0 ? (
    <p className="text-sm text-secondary">{empty}</p>
  ) : (
    <ul aria-label={label} className="space-y-3">
      {rows.map((row) => (
        <ShareRow key={row.key} row={row} />
      ))}
    </ul>
  );

const AttemptList: React.FC<{ items: AttemptSummary[]; label: string }> = ({ items, label }) => (
  <ol aria-label={label} className="space-y-3">
    {items.map((a) => (
      <li key={a.id} className="min-w-0">
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 text-sm leading-snug text-primary line-clamp-2">
            {a.question}
          </span>
          <span className="font-mono text-sm font-bold tabular-nums text-primary whitespace-nowrap">
            {a.mark}/{a.totalMarks}
          </span>
        </div>
        <p className="t-label text-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{formatVerbLabel(a.verb)}</span>
          <span aria-hidden="true">·</span>
          <span>Band {a.band}</span>
          <span aria-hidden="true">·</span>
          <span>Attempt {a.attemptNumber}</span>
          <span aria-hidden="true">·</span>
          <span>{formatAttemptWhen(a.at)}</span>
          {a.assisted && <AssistanceBadge assisted />}
        </p>
      </li>
    ))}
  </ol>
);

/** The running standing as a small line, with its first and latest values in words. */
const TrendLine: React.FC<{ points: TrendPoint[] }> = ({ points }) => {
  if (points.length < 2) {
    return (
      <p className="text-sm text-secondary">
        The line appears once you have marked answers on more than one day.
      </p>
    );
  }
  const w = 320;
  const h = 96;
  const pad = 8;
  const x = (i: number) => pad + (i * (w - pad * 2)) / (points.length - 1);
  const y = (share: number) => h - pad - share * (h - pad * 2);
  const path = points
    .map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.share).toFixed(1)}`)
    .join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <figure>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`Average share of the marks went from ${pct(first.share)} on ${first.day} to ${pct(last.share)} on ${last.day}`}
        className="w-full h-24 text-accent"
        preserveAspectRatio="none"
      >
        <line
          x1={pad}
          x2={w - pad}
          y1={y(REVISE_BELOW)}
          y2={y(REVISE_BELOW)}
          className="stroke-slate-300 dark:stroke-white/15"
          strokeDasharray="4 4"
        />
        {/* The line draws itself in from the left, and each point lights as the
            line reaches it. Under reduced motion the line is drawn at once. */}
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          pathLength={1}
          className="dashboard-trend-path"
        />
        {points.map((p, i) => (
          <circle
            key={p.day}
            cx={x(i)}
            cy={y(p.share)}
            r={3}
            fill="currentColor"
            className="dashboard-trend-dot"
            style={{ '--i': i } as React.CSSProperties}
          />
        ))}
      </svg>
      <figcaption className="mt-2 text-xs leading-relaxed text-secondary">
        Average across every question you have tried, using your latest attempt at each:{' '}
        {pct(first.share)} at the start, {pct(last.share)} now. The dashed line is{' '}
        {pct(REVISE_BELOW)}.
      </figcaption>
    </figure>
  );
};

export const DashboardView: React.FC<{ dashboard: Dashboard }> = ({ dashboard: d }) => (
  <div className="space-y-6">
    <p className="text-sm leading-relaxed text-secondary">
      {d.questions} {d.questions === 1 ? 'question' : 'questions'} and {d.attempts}{' '}
      {d.attempts === 1 ? 'attempt' : 'attempts'} marked on this device. On your latest attempt at
      each question you earn <span className="font-semibold text-primary">{pct(d.share)}</span> of
      the marks.
    </p>

    {d.recommendations.length > 0 && (
      <Card title="What to revise next">
        <ol className="space-y-3">
          {d.recommendations.map((r) => (
            <li key={r.kind} className="min-w-0">
              <p className="text-sm font-semibold text-primary">{r.title}</p>
              <p className="text-sm leading-relaxed text-secondary">{r.reason}</p>
            </li>
          ))}
        </ol>
      </Card>
    )}

    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Improvement over time">
        <TrendLine points={d.trend} />
        {d.improvements.length > 0 && (
          <ul aria-label="Questions you have rewritten" className="mt-4 space-y-2">
            {d.improvements.slice(0, 4).map((i) => {
              const up = i.latest.mark > i.first.mark;
              return (
                <li key={i.promptId} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 text-sm leading-snug text-primary line-clamp-1">
                    {i.question}
                  </span>
                  <span
                    className={`font-mono text-sm font-bold tabular-nums whitespace-nowrap ${
                      up
                        ? 'text-emerald-800 dark:text-emerald-300'
                        : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {i.first.mark} → {i.latest.mark}/{i.totalMarks}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Independent and AI-assisted">
        <dl className="grid grid-cols-2 gap-4">
          {(
            [
              ['Your own writing', d.split.independent],
              ['AI-assisted', d.split.assisted],
            ] as const
          ).map(([label, s]) => (
            <div key={label} className="min-w-0 rounded-xl bg-surface-inset p-4">
              <dt className="t-label text-secondary">{label}</dt>
              <dd className="mt-1 font-mono text-2xl font-bold tabular-nums text-primary">
                {s.share === null ? '–' : pct(s.share)}
              </dd>
              <dd className="t-label text-muted">
                {s.attempts} {s.attempts === 1 ? 'attempt' : 'attempts'}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs leading-relaxed text-secondary">
          An attempt counts as AI-assisted when it reuses wording from an improved response. Your
          own writing is the truer guide to how you would go in the exam.
        </p>
      </Card>
    </div>

    {d.weaknesses.length > 0 && (
      <Card title="Recurring weaknesses" note="Cost marks on two or more questions">
        <ul className="space-y-3">
          {d.weaknesses.map((w) => (
            <li key={w.key} className="min-w-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold text-primary">{w.label}</span>
                <span className="t-label tabular-nums text-muted whitespace-nowrap">
                  {marksLabel(w.marksLost)} lost · {w.questions} questions
                </span>
              </div>
              <p className="text-sm leading-relaxed text-secondary">{w.advice}</p>
            </li>
          ))}
        </ul>
      </Card>
    )}

    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="By syllabus outcome" note="Weakest first" className="lg:col-span-2">
        <ShareTable
          rows={d.byOutcome}
          label="Share of marks by syllabus outcome"
          empty="None of the questions you have answered is linked to a syllabus outcome yet."
        />
      </Card>
      <Card title="By command verb" note="Weakest first">
        <ShareTable
          rows={d.byVerb}
          label="Share of marks by command verb"
          empty="No marked answers yet."
        />
      </Card>
      <Card title="By question value">
        <ShareTable
          rows={d.byValue}
          label="Share of marks by question value"
          empty="No marked answers yet."
        />
      </Card>
      <Card title="Recent attempts">
        <AttemptList items={d.recent} label="Recent attempts, newest first" />
      </Card>
      <Card title="Best attempts">
        <AttemptList items={d.best} label="Best attempts, highest share first" />
      </Card>
    </div>
  </div>
);

/**
 * Hands the student's marked work to their teacher as one file. Until online
 * accounts are set up, this is how a teacher sees a class's work: the student
 * sends the file and the teacher adds it to the Teacher hub.
 */
const HandInCard: React.FC<{
  attempts: JournalAttempt[];
  courses: Course[];
  student: WorkPackStudent;
}> = ({ attempts, courses, student }) => {
  const [saved, setSaved] = useState(false);
  const save = () => {
    const pack = buildWorkPack(attempts, courses, student);
    saveTextFile(workPackFileName(pack), JSON.stringify(pack), 'application/json');
    setSaved(true);
  };
  return (
    <Card title="Share your work with your teacher">
      <p className="text-sm leading-relaxed text-secondary">
        Save a work pack of your {attempts.length} marked{' '}
        {attempts.length === 1 ? 'answer' : 'answers'}, with the feedback on each, and send the file
        to your teacher (by email or Google Classroom, for example). They add it to their Teacher
        hub to see how the class is going. Save a new one whenever you have more to share.
      </p>
      <button
        type="button"
        onClick={save}
        className="mt-4 inline-flex items-center gap-2 min-h-11 px-4 rounded-lg text-sm font-bold bg-indigo-600 text-white shadow-sm can-hover:hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[rgb(var(--color-accent))]"
      >
        <Send className="w-4 h-4" aria-hidden="true" />
        Save work pack
      </button>
      {saved && (
        <p role="status" className="mt-2 text-xs text-secondary">
          Saved to your downloads. Send that file to your teacher.
        </p>
      )}
    </Card>
  );
};

const StudentDashboard: React.FC<StudentDashboardProps> = ({ attempts, courses, student }) => {
  const dashboard = useMemo(
    () => (attempts.length ? buildDashboard(attempts, courses) : null),
    [attempts, courses]
  );
  if (!dashboard) return null;
  return (
    <>
      <DashboardView dashboard={dashboard} />
      {student && <HandInCard attempts={attempts} courses={courses} student={student} />}
    </>
  );
};

export default StudentDashboard;
