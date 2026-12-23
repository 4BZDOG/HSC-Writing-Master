import React, { useId } from 'react';
import type { FlagKind, StudentFlag } from '../../utils/classRecords';

/**
 * Small pieces shared by the Teacher hub's panels, so each panel reads as part of
 * one tool. Colours come from the theme tokens, and a state is never shown by
 * colour alone: every bar has its figure beside it, every flag its words.
 */

/** A card on the hub's body. */
export const HUB_CARD =
  'min-w-0 rounded-panel border border-slate-300 bg-surface shadow-sm dark:border-white/10 dark:bg-white/[0.03] dark:shadow-none p-4 sm:p-5';

export const HUB_TITLE = 't-display text-base tracking-tight text-primary';

/** A quiet button for the hub's bars and cards. 44px tall on touch, compact on a mouse.
 *  Its edge is `border-edge`, the control edge that clears 3:1 on paper in the light
 *  theme (`slate-300` did not, at about 1.5:1). */
export const HUB_BUTTON =
  'inline-flex items-center justify-center gap-1.5 min-h-11 sm:min-h-9 px-3 rounded-lg text-xs font-bold border border-edge bg-surface text-primary can-hover:hover:bg-surface-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] disabled:opacity-50';

/** The one main action on a card. Solid indigo-600 in both themes, the same primary as
 *  the creator dialogs and the teacher and school set-up beside the hub (creatorChrome.ts),
 *  so a teacher meets one primary action across the tools, not a sky-blue one here. */
export const HUB_PRIMARY =
  'inline-flex items-center justify-center gap-1.5 min-h-11 sm:min-h-9 px-3 rounded-lg text-xs font-bold text-white bg-indigo-600 shadow-sm can-hover:hover:bg-indigo-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] disabled:opacity-50 disabled:cursor-not-allowed';

/** The one action that removes something for good. The same fill as the
 *  destructive confirmation dialog (ConfirmationModal), so "delete" reads alike wherever it is. */
export const HUB_DANGER =
  'inline-flex items-center justify-center gap-1.5 min-h-11 sm:min-h-9 px-3 rounded-lg text-xs font-bold text-white bg-red-600 shadow-sm can-hover:hover:bg-red-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] disabled:opacity-50 disabled:cursor-not-allowed';

export const HUB_INPUT =
  'min-h-11 sm:min-h-9 rounded-lg border border-edge bg-surface-inset px-3 text-sm text-primary outline-none focus:border-[rgb(var(--color-accent))] focus:ring-2 focus:ring-[rgb(var(--color-accent))]/30';

/** A drop-down in the hub. The browser's own arrow sits against the border, so
 *  `select-chevron` (index.css) draws one inside the padding, as the creator dialogs do. */
export const HUB_SELECT = `${HUB_INPUT} select-chevron max-w-full pr-9`;

export const HubCard: React.FC<{
  title: string;
  note?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, note, action, children, className = '' }) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${HUB_CARD} ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 mb-4">
        <div className="min-w-0">
          <h3 id={id} className={HUB_TITLE}>
            {title}
          </h3>
          {note && <p className="text-xs leading-relaxed text-secondary mt-1">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
};

/** A figure in a card's head. `rounded-xl`, not `rounded-tile`: the tile is a wide box, and
 *  a percentage radius on a wide box draws an ellipse. `rounded-tile` is for square icon tiles. */
export const StatTile: React.FC<{ label: string; value: string; sub?: string }> = ({
  label,
  value,
  sub,
}) => (
  <div className="min-w-0 rounded-xl border border-slate-200 dark:border-white/10 bg-surface-inset px-4 py-3">
    <div className="t-label text-muted">{label}</div>
    <div className="text-2xl font-black tabular-nums text-primary mt-0.5">{value}</div>
    {sub && <div className="text-[11px] leading-snug text-secondary mt-0.5">{sub}</div>}
  </div>
);

/** Below this share of the marks a bar reads as one to revise. */
export const WEAK_SHARE = 0.6;

/** A share-of-marks bar with its figure. A null share draws an empty track and a dash. */
export const ShareBar: React.FC<{ share: number | null; label?: string }> = ({ share, label }) => {
  const pctValue = share == null ? null : Math.round(share * 100);
  const tone =
    share == null
      ? ''
      : share < 0.4
        ? 'bg-red-600 dark:bg-red-400'
        : share < WEAK_SHARE
          ? 'bg-amber-600 dark:bg-amber-400'
          : 'bg-emerald-700 dark:bg-emerald-400';
  return (
    <div className="flex items-center gap-2 min-w-[110px]" aria-label={label}>
      <div className="flex-1 h-2 rounded-full overflow-hidden bg-slate-200 dark:bg-white/10">
        {pctValue != null && (
          <div
            className={`h-full rounded-full ${tone}`}
            style={{ width: `${Math.max(2, pctValue)}%` }}
          />
        )}
      </div>
      <span className="w-10 text-right font-mono text-xs font-bold tabular-nums text-primary">
        {pctValue == null ? '–' : `${pctValue}%`}
      </span>
    </div>
  );
};

const FLAG_TONE: Record<FlagKind, string> = {
  low: 'border-red-300 bg-red-50 text-red-800 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-200',
  falling:
    'border-red-300 bg-red-50 text-red-800 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-200',
  overdue:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200',
  assisted:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200',
  inactive:
    'border-slate-300 bg-slate-100 text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-300',
};

export const FlagChip: React.FC<{ flag: StudentFlag }> = ({ flag }) => (
  <span
    title={flag.detail}
    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${FLAG_TONE[flag.kind]}`}
  >
    {flag.label}
  </span>
);

/** A tiny line of a student's share per answer, oldest first. */
export const Sparkline: React.FC<{ values: number[]; label: string }> = ({ values, label }) => {
  if (values.length < 2) return <span className="text-xs text-muted">–</span>;
  const w = 72;
  const h = 20;
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - v * h).toFixed(1)}`)
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        className="text-[rgb(var(--color-accent))]"
      />
    </svg>
  );
};

/** "today", "yesterday", "5 days ago", for when a student last answered. */
export const formatSince = (iso: string | null, now: number = Date.now()): string => {
  if (!iso) return 'never';
  const days = Math.floor((now - new Date(iso).getTime()) / (24 * 60 * 60 * 1000));
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
};
