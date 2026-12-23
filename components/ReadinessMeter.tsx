import { ChevronDown } from 'lucide-react';
import React from 'react';
import { ReadinessResult, getReadinessChroma } from '../utils/draftReadiness';

interface ReadinessMeterProps {
  readiness: ReadinessResult;
  /** Drop the word label and show just the bar + percentage, for tight rows. */
  compact?: boolean;
  onOpenChecks?: () => void;
  className?: string;
  /** Replaces the track's width classes, so the footer can let the bar take the
   *  spare width of its group. */
  barClassName?: string;
}

/**
 * A slim, live "draft readiness" meter: a track that fills as the draft becomes
 * more complete, climbing the app's six-step band COLOUR palette purely as a
 * familiar visual language.
 *
 * It is deliberately NOT a band or a predicted mark — the colour only ever
 * signals mechanical completeness (see utils/draftReadiness.ts) and it is never
 * shown alone: the numeric `%` and a completeness WORD ("Getting there") always
 * travel with the hue, and the whole control is a `role="progressbar"`. An empty
 * draft sits at a calm slate (level 0, "Start writing"), never band-1 red.
 *
 * Colour comes exclusively from `getReadinessChroma`, which delegates to the
 * canonical `getBandConfig` — so light/dark/print variants and AA contrast come
 * for free and no band colour is hard-coded here. The hue is confined to the
 * fill and the track; the text sits on the panel background using theme tokens,
 * so body-text contrast is never affected.
 */
const ReadinessMeter: React.FC<ReadinessMeterProps> = React.memo(
  ({ readiness, compact = false, onOpenChecks, className = '', barClassName }) => {
    // One number: the % (bar, figure and ARIA value) is `percent`, the calibrated
    // readiness. The word comes from `label`, the hue from `chromaLevel` (capped
    // at the question's target band). All three are derived from the same level.
    const { percent, label, chromaLevel } = readiness;
    const chroma = getReadinessChroma(chromaLevel);

    return (
      <div
        className={`flex items-center gap-x-2 gap-y-1 print:hidden ${compact ? '' : 'flex-wrap'} ${className}`}
        // print:hidden — a live pre-submission signal has no place on paper.
      >
        {!compact && (
          // Each label is kept whole. In the 1280px two-column layout the meter is
          // narrow, and "Draft readiness" and "Start writing" each broke onto two
          // lines. Now the word drops under the name when there is no room beside it.
          // The labels take the whole row, so the track is always under them. Capped at
          // the row itself, a meter wider than the cap (anyone with no markings count
          // beside it) had room for a stub of track after the word.
          <div className="w-full">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 max-w-[22rem] whitespace-nowrap text-[rgb(var(--color-text-secondary))]">
              {onOpenChecks ? (
                <button
                  type="button"
                  onClick={onOpenChecks}
                  aria-label="Draft readiness, open writing checks"
                  title="Check length, syllabus terms and structure"
                  className="t-label -my-2 py-2 inline-flex items-center gap-1 hover:underline underline-offset-4"
                >
                  Draft readiness <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              ) : (
                <span className="t-label">Draft readiness</span>
              )}
              <span className="t-label text-[rgb(var(--color-text-muted))] light:text-slate-600">
                {label}
              </span>
            </div>
          </div>
        )}
        <div
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Draft readiness: ${label}, ${percent}%`}
          // slate-300 in the light theme: the footer it sits on is itself a pale
          // slate, and slate-200 left an empty bar all but invisible there.
          className={`relative h-1.5 rounded-full overflow-hidden bg-slate-300 dark:bg-white/10 ${
            barClassName ?? 'w-16 sm:w-20 shrink-0'
          }`}
        >
          {/* Fill: the band-config gradient for levels 1–6, slate for level 0.
              A short transition keeps the climb smooth; reduced-motion turns it
              off so nothing animates for a student who has asked for stillness. */}
          <div
            className={`absolute inset-y-0 left-0 rounded-full bg-gradient-to-r ${chroma.config.gradient} transition-all duration-500 ease-out motion-reduce:transition-none`}
            style={{ width: `${percent}%` }}
          />
        </div>
        <span className="text-[10px] font-bold font-mono tabular-nums text-[rgb(var(--color-text-muted))] light:text-slate-600 shrink-0">
          {percent}%
        </span>
      </div>
    );
  }
);

ReadinessMeter.displayName = 'ReadinessMeter';
export default ReadinessMeter;
