import React from 'react';
import { getBandHex } from '../utils/renderUtils';

/**
 * The app's one inline spinner.
 *
 * Fifty-odd places drew their own wait: a spinning Loader2 at 14px here, 16px
 * there, 20px on a card, a RefreshCw that turned in one button and sat still in
 * the next. This replaces them with one mark on one scale.
 *
 * The mark is the band scale, turned into a ring: six dots, one per band, in the
 * colours students meet everywhere else (`getBandHex`). The ring ticks round one
 * band at a time, the way a clock's second hand steps, so a wait looks like the
 * scale being walked. Each tick lands with a small overshoot and settles, and the
 * band that arrives at twelve o'clock pops once. The bands therefore read in
 * order, red, orange, yellow, green, blue, purple, and the whole cycle is 1.2s:
 * one full walk, as before.
 *
 * Under reduced motion the rule that ends every animation leaves the base style,
 * so the ring stands still with all six bands lit. That is the finished picture,
 * and a reader who asked for no motion still sees that something is busy.
 *
 * It is decorative by default: a button or a line beside it already says what is
 * being waited on, so it is hidden from assistive technology. Pass `label` when
 * it stands alone, and it becomes a status with that name.
 */

export type BandSpinnerSize = 'xs' | 'sm' | 'md' | 'lg';

/** The scale, in CSS pixels across. Use these; a new size is a new step here. */
export const BAND_SPINNER_PX: Record<BandSpinnerSize, number> = {
  xs: 12,
  sm: 16,
  md: 24,
  lg: 32,
};

const BANDS = [1, 2, 3, 4, 5, 6] as const;

/**
 * The ring's beat, in milliseconds, and where in the beat it has settled. These
 * match the `band-spinner-tick` keyframes in index.css, which hold a 1.2s cycle
 * of six beats: 200ms each, settled 140ms in.
 */
const BEAT_MS = 200;
const SETTLE_MS = 140;

/**
 * When the dot at index `i` pops. Band 2 (index 1) is at twelve o'clock after the
 * first beat, so it pops at the first settle; band 1 is there at the start and
 * comes back after the sixth beat, so it pops last.
 */
const popDelayMs = (i: number): number => ((i + 5) % 6) * BEAT_MS + SETTLE_MS;

interface BandSpinnerProps {
  size?: BandSpinnerSize;
  /**
   * `band` paints the six colours, for a wait on a neutral surface. `current`
   * paints every dot in the text colour, for a wait inside a solid button: a
   * red or indigo button would swallow the red and the purple dots.
   */
  tone?: 'band' | 'current';
  /** Names the wait for a screen reader, when nothing visible does. */
  label?: string;
  className?: string;
}

const BandSpinner: React.FC<BandSpinnerProps> = ({
  size = 'sm',
  tone = 'band',
  label,
  className = '',
}) => {
  const px = BAND_SPINNER_PX[size];
  // Three pixels is the least a dot can be and still read as a dot at 12px.
  const dot = Math.max(3, Math.round(px * 0.25));
  const radius = (px - dot) / 2;
  const centre = px / 2;

  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`band-spinner relative inline-block shrink-0 align-middle ${className}`}
      style={{ width: px, height: px }}
    >
      <span className="band-spinner-ring">
        {BANDS.map((band, i) => {
          // Band 1 at twelve o'clock, then clockwise: the order of the scale.
          const angle = ((-90 + i * 60) * Math.PI) / 180;
          const x = centre + radius * Math.cos(angle) - dot / 2;
          const y = centre + radius * Math.sin(angle) - dot / 2;
          return (
            <span
              key={band}
              className="band-spinner-dot absolute rounded-full"
              style={{
                left: x,
                top: y,
                width: dot,
                height: dot,
                backgroundColor: tone === 'current' ? 'currentColor' : getBandHex(band),
                animationDelay: `${popDelayMs(i)}ms`,
              }}
            />
          );
        })}
      </span>
    </span>
  );
};

export default BandSpinner;
