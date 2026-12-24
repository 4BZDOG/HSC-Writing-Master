import React from 'react';
import { DotPoint, Prompt } from '../../../types';
import MicroLabel from '../../MicroLabel';
import {
  AuditTone,
  STANDARD_SCORE,
  TreeNode,
  auditFilter,
  qualityOf,
  rowProblems,
} from './auditModel';

/**
 * The Content Audit Studio's small presentational pieces — the instrument
 * metric readout, the filter row, and the per-row gap badges. Extracted from ContentAuditModal so the modal file holds
 * orchestration rather than also being the definition site for its chrome.
 */

/**
 * One colour decision per gap, used by both the filter chip and the row badge
 * that means the same thing. The two used to be written out separately at each
 * site and were described in a comment as "colour-matched to the filter chips
 * above" — a promise nothing held. Here the chip and the badge read the same
 * row, so they cannot drift apart.
 */
export const AUDIT_TONE: Record<AuditTone, { badge: string; dot: string }> = {
  red: {
    badge:
      'bg-red-500/10 border-red-500/30 text-red-400 light:bg-red-50 light:border-red-300 light:text-red-700',
    dot: 'bg-red-400 light:bg-red-600',
  },
  indigo: {
    badge:
      'bg-indigo-500/10 border-indigo-500/30 text-indigo-400 light:bg-indigo-50 light:border-indigo-300 light:text-indigo-700',
    dot: 'bg-indigo-400 light:bg-indigo-600',
  },
  amber: {
    badge:
      'bg-amber-500/10 border-amber-500/30 text-amber-400 light:bg-amber-50 light:border-amber-300 light:text-amber-700',
    dot: 'bg-amber-400 light:bg-amber-600',
  },
  pink: {
    badge:
      'bg-pink-500/10 border-pink-500/30 text-pink-400 light:bg-pink-50 light:border-pink-300 light:text-pink-700',
    dot: 'bg-pink-400 light:bg-pink-600',
  },
  orange: {
    badge:
      'bg-orange-500/10 border-orange-500/30 text-orange-400 light:bg-orange-50 light:border-orange-300 light:text-orange-700',
    dot: 'bg-orange-400 light:bg-orange-600',
  },
  rose: {
    badge:
      'bg-rose-500/10 border-rose-500/30 text-rose-400 light:bg-rose-50 light:border-rose-300 light:text-rose-700',
    dot: 'bg-rose-400 light:bg-rose-600',
  },
  fuchsia: {
    badge:
      'bg-fuchsia-500/10 border-fuchsia-500/30 text-fuchsia-400 light:bg-fuchsia-50 light:border-fuchsia-300 light:text-fuchsia-700',
    dot: 'bg-fuchsia-400 light:bg-fuchsia-600',
  },
  violet: {
    badge:
      'bg-violet-500/10 border-violet-500/30 text-violet-400 light:bg-violet-50 light:border-violet-300 light:text-violet-700',
    dot: 'bg-violet-400 light:bg-violet-600',
  },
  sky: {
    badge:
      'bg-sky-500/10 border-sky-500/30 text-sky-400 light:bg-sky-50 light:border-sky-300 light:text-sky-700',
    dot: 'bg-sky-400 light:bg-sky-600',
  },
  teal: {
    badge:
      'bg-teal-500/10 border-teal-500/30 text-teal-400 light:bg-teal-50 light:border-teal-300 light:text-teal-700',
    dot: 'bg-teal-400 light:bg-teal-600',
  },
};

export const InstrumentMetric = ({
  label,
  value,
  colorClass,
}: {
  label: string;
  value: string | number;
  colorClass: string;
}) => (
  <div className="flex flex-col px-3 md:px-5 border-r border-white/5 light:border-slate-200 last:border-r-0">
    <MicroLabel className="text-white/50 light:text-slate-600 whitespace-nowrap">
      {label}
    </MicroLabel>
    <span className={`text-2xl font-black tracking-tighter tabular-nums ${colorClass}`}>
      {value}
    </span>
  </div>
);

/**
 * One filter as a row in the control rail. As rows the counts line up in one column, so "which
 * problem does this library have most of" is a glance down it. Below `md` the same rows lie
 * down into a line that scrolls sideways. The rail leaves out a filter that matches nothing, so
 * there is no disabled state here.
 */
export const FilterRow = ({
  active,
  tone,
  label,
  count,
  title,
  onClick,
}: {
  active: boolean;
  tone: AuditTone;
  label: string;
  count: number;
  title?: string;
  onClick: () => void;
}) => (
  <button
    onClick={onClick}
    title={title}
    aria-pressed={active}
    className={`t-label shrink-0 md:w-full flex items-center gap-2.5 pl-2.5 pr-3 h-11 sm:h-9 rounded-lg border text-left whitespace-nowrap transition-colors ${
      active
        ? AUDIT_TONE[tone].badge
        : 'border-transparent text-slate-400 light:text-slate-600 hover:bg-white/5 light:hover:bg-slate-100'
    }`}
  >
    <span
      aria-hidden="true"
      className={`w-1.5 h-1.5 rounded-full shrink-0 ${AUDIT_TONE[tone].dot}`}
    />
    <span className="flex-1 min-w-0 truncate">{label}</span>
    <span className="tabular-nums shrink-0">{count.toLocaleString('en-GB')}</span>
  </button>
);

/**
 * What is missing under a branch, without expanding it.
 *
 * A course, topic or sub-topic row carried a name at the left and a coverage
 * figure at the right, with nothing between them — on a wide window that was
 * most of the row. It was also the row that could not answer the question this
 * screen exists for: coverage says how many dot points have A question, and
 * says nothing about the eighty questions underneath with no marking guide.
 * Finding that out meant expanding the branch, or toggling each filter in turn
 * and reading the tree back.
 *
 * So the space between the name and the coverage bar carries the branch's own
 * tally, one figure per gap, in the same colours as the rail and the row
 * badges. Only gaps that exist are shown, coarsest first, four at most —
 * beyond four this is a table and it belongs in the tree, not on one line.
 */
export const BranchGapSummary: React.FC<{ stats: TreeNode['stats'] }> = ({ stats }) => {
  const entries: { tone: AuditTone; count: number; label: string }[] = (
    [
      {
        tone: 'red',
        count: stats.totalDotPoints - stats.coveredDotPoints,
        label: 'dot points with no questions',
      },
      {
        tone: 'indigo',
        count: stats.missingMarkingCriteria,
        label: 'questions with no marking guide',
      },
      { tone: 'amber', count: stats.missingSamples, label: 'questions with no sample answer' },
      { tone: 'pink', count: stats.missingOutcomes, label: 'questions with no outcome linked' },
      { tone: 'orange', count: stats.rubricNotDescending, label: 'non-standard marking guides' },
    ] as { tone: AuditTone; count: number; label: string }[]
  ).filter((e) => e.count > 0);

  // Nothing at all when a branch is clean. The first draft said "No gaps"
  // there, which on a healthy library is the same two words repeated down
  // fifteen hundred rows; the absence of a tally, beside a coverage bar that
  // is already full, says it without saying it.
  if (entries.length === 0) return null;

  return (
    <span className="flex items-center gap-3">
      {entries.slice(0, 4).map((e) => (
        <span
          key={e.tone}
          title={`${e.count} ${e.label}`}
          className="flex items-center gap-1.5 whitespace-nowrap"
        >
          <span
            aria-hidden="true"
            className={`w-1.5 h-1.5 rounded-full ${AUDIT_TONE[e.tone].dot}`}
          />
          <span className="font-mono text-[10px] tabular-nums text-slate-400 light:text-slate-600">
            {e.count}
          </span>
        </span>
      ))}
    </span>
  );
};

const GAP_BADGE_BASE = 't-label px-1.5 py-0.5 rounded-lg border whitespace-nowrap';

/**
 * Inline data-quality flags on tree rows, colour-matched to the filter chips
 * above, so problem content is identifiable while browsing — not only after
 * toggling a filter. Memoised on the node, whose identity only changes when
 * Immer actually replaces the entity behind it, so selecting or expanding a row
 * no longer re-derives every badge in the tree.
 */
const GapBadgesInner: React.FC<{ node: TreeNode }> = ({ node }) => {
  const badges: { label: string; tone: string; title: string }[] = [];

  if (node.type === 'dotPoint') {
    const dp = node.dataRef as DotPoint;
    if (node.verbInfo) {
      const tierColour =
        node.verbInfo.tier >= 4
          ? 'bg-purple-500/10 border-purple-500/30 text-purple-400 light:bg-purple-50 light:border-purple-300 light:text-purple-700'
          : node.verbInfo.tier >= 3
            ? 'bg-sky-500/10 border-sky-500/30 text-sky-400 light:bg-sky-50 light:border-sky-300 light:text-sky-700'
            : 'bg-slate-500/10 border-slate-500/30 text-slate-400 light:bg-slate-100 light:border-slate-300 light:text-slate-600';
      badges.push({
        label: `T${node.verbInfo.tier}`,
        tone: tierColour,
        title: `${node.verbInfo.term} — Bloom's tier ${node.verbInfo.tier}`,
      });
    }
    if (dp.focusAreas && dp.focusAreas.length > 0) {
      badges.push({
        label: `${dp.focusAreas.length} FA`,
        tone: AUDIT_TONE.teal.badge,
        title: `${dp.focusAreas.length} focus area${dp.focusAreas.length === 1 ? '' : 's'}: ${dp.focusAreas.slice(0, 3).join(', ')}${dp.focusAreas.length > 3 ? '…' : ''}`,
      });
    }
  }
  rowProblems(node).forEach((problem) => {
    // The score below says it with a figure.
    if (problem.filter === 'lowQuality') return;
    badges.push({
      label: problem.label,
      tone: AUDIT_TONE[auditFilter(problem.filter).tone].badge,
      title: problem.detail,
    });
  });
  const score = qualityOf(node);
  if (score !== null)
    badges.push({
      label: `Score ${score}`,
      tone:
        score >= STANDARD_SCORE
          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 light:bg-emerald-50 light:border-emerald-300 light:text-emerald-700'
          : AUDIT_TONE.fuchsia.badge,
      title: (node.dataRef as Prompt).qualityNotes || 'How well it meets the question standard',
    });

  if (badges.length === 0) return null;
  return (
    <span className="group-data-[compact]/tree:max-2xl:!hidden hidden md:flex items-center gap-1.5 shrink-0">
      {badges.map((b) => (
        <span key={b.label} title={b.title} className={`${GAP_BADGE_BASE} ${b.tone}`}>
          {b.label}
        </span>
      ))}
    </span>
  );
};

export const GapBadges = React.memo(GapBadgesInner);
GapBadges.displayName = 'GapBadges';
