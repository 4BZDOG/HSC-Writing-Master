import React from 'react';
import { History, RotateCcw } from 'lucide-react';

/**
 * What the Written Response header says about the student's earlier attempts at
 * this question: the latest mark, the feedback history, and a Try again.
 *
 * It is two chips on the title's second line, beside the band chip. That line
 * is where the card keeps its facts, and it already has the room. The attempts
 * used to sit in a bar above this card, which pushed the card's header below the
 * question card's and broke the pair (see utils/cardChrome). A row in the header
 * costs the pair nothing, because both headers are held to one height.
 */
export interface AttemptStatus {
  /** The latest marked attempt's number, from 1. */
  attemptNumber: number;
  /** That attempt's mark, and the question's total marks. */
  mark: number;
  totalMarks: number;
  /** How many attempts there are at this question. */
  attemptCount: number;
  /** False at full marks: there is nothing to earn by trying again. */
  canTryAgain: boolean;
  /** Whether the Try again guidance is open beneath the header. */
  tryingAgain: boolean;
  onOpenHistory: () => void;
  onToggleTryAgain: () => void;
}

/** The chip's shape, matching the band chip beside it. The colours differ by state. */
const CHIP_BASE =
  'inline-flex items-center gap-1.5 t-label leading-none whitespace-nowrap px-2 py-1 rounded-lg border border-white/15 light:border-white/60 shadow-sm backdrop-blur-sm transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/90';

const CHIP_IDLE = `${CHIP_BASE} bg-black/20 text-white hover:bg-black/30`;

/** Open: the chip turns solid white, so a student can see the guidance is on. */
const CHIP_PRESSED = `${CHIP_BASE} bg-white text-slate-900 border-white hover:bg-white/90`;

const AttemptChips: React.FC<{ status: AttemptStatus }> = ({ status }) => {
  const { attemptNumber, mark, totalMarks, attemptCount, canTryAgain, tryingAgain } = status;
  const historyLabel = attemptCount > 1 ? `All ${attemptCount} attempts` : 'See feedback';

  return (
    <>
      <button
        type="button"
        onClick={status.onOpenHistory}
        title={historyLabel}
        aria-label={`Attempt ${attemptNumber} marked ${mark} out of ${totalMarks}. ${historyLabel}`}
        className={`${CHIP_IDLE} max-sm:min-h-11 max-sm:px-3`}
      >
        <History className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Attempt {attemptNumber}</span>
        <span aria-hidden="true" className="opacity-70">
          ·
        </span>
        <span className="font-mono font-bold tabular-nums">
          {mark}/{totalMarks}
        </span>
      </button>
      {canTryAgain && (
        <button
          type="button"
          onClick={status.onToggleTryAgain}
          aria-pressed={tryingAgain}
          title={
            tryingAgain
              ? 'Hide the Try again guidance'
              : 'Try again: rewrite with the marker’s guidance beside you'
          }
          aria-label="Try again"
          className={`${tryingAgain ? CHIP_PRESSED : CHIP_IDLE} max-sm:size-11 max-sm:justify-center max-sm:p-0`}
        >
          <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {/* The label waits for the wide header, as the toolbar's do. Below
              that the icon carries it; `aria-label` keeps the name whole. */}
          <span aria-hidden="true" className="hidden min-[1600px]:inline">
            Try again
          </span>
        </button>
      )}
    </>
  );
};

export default AttemptChips;
