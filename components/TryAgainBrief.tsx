import React, { useId, useMemo, useState } from 'react';
import { ChevronDown, Eraser, History, Target, X } from 'lucide-react';
import type { Prompt } from '../types';
import type { JournalAttempt } from '../services/attemptJournal';
import type { TryAgainContext } from '../hooks/useGemini';
import { nextMarkGuidance } from '../utils/attemptProgress';
import { getBandConfig, renderFormattedText } from '../utils/renderUtils';
import { getBandForMark, getCommandTermInfo } from '../data/commandTerms';
import { marksLabel } from '../utils/marksLabel';
import { SECONDARY_ACTION } from './feedback/feedbackChrome';

interface TryAgainBriefProps {
  prompt: Prompt;
  /** This question's attempts, oldest first. */
  attempts: JournalAttempt[];
  /** The retry under way, if any. Nothing renders without one. */
  tryAgain: TryAgainContext | null;
  /** The plan withholds the per-criterion prose; marks and headings only. */
  feedbackLocked: boolean;
  onEndTryAgain: () => void;
  onOpenHistory: () => void;
  /** Clears the draft so the student rewrites from nothing. Undoable by the caller. */
  onStartBlank?: () => void;
  className?: string;
}

/**
 * The guidance a student rewrites against, opened beneath the Written Response
 * header by its Try again chip.
 *
 * Once a student chooses Try again, the feedback modal closes and the draft is
 * theirs again. This carries what the marker said they were missing, the mark
 * they are going for and the criteria that still have marks to give, so they
 * rewrite in their own words instead of copying a model answer. It never shows
 * the AI rewrite: that is what makes the next attempt independent.
 *
 * It sits inside the writing card, under its header, so the header stays level
 * with the question card's. It folds to one line by default, and the criteria
 * open on request, so the writing area keeps its room.
 */
const TryAgainBrief: React.FC<TryAgainBriefProps> = ({
  prompt,
  attempts,
  tryAgain,
  feedbackLocked,
  onEndTryAgain,
  onOpenHistory,
  onStartBlank,
  className = '',
}) => {
  const headingId = useId();
  const panelId = useId();
  // Folded by default. Open, the criteria take the card's writing room, and a
  // student who has just chosen Try again wants the target and the way back to
  // the page, with the list one press away.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const mine = useMemo(
    () => attempts.filter((a) => a.promptId === prompt.id),
    [attempts, prompt.id]
  );
  const latest = mine[mine.length - 1];
  const active = tryAgain?.promptId === prompt.id ? tryAgain : null;
  const from = active ? (mine.find((a) => a.id === active.fromAttemptId) ?? latest) : latest;
  const guidance = useMemo(
    () => (from ? nextMarkGuidance(from.result, prompt.totalMarks) : null),
    [from, prompt.totalMarks]
  );

  if (!active || !from || !guidance) return null;

  const targetBand = getBandForMark(
    guidance.targetMark,
    prompt.totalMarks,
    getCommandTermInfo(prompt.verb).tier
  );
  const targetConfig = getBandConfig(targetBand);
  const fromConfig = getBandConfig(from.result.overallBand);
  const workCount = guidance.focus.length;

  return (
    <section
      aria-labelledby={headingId}
      className={`relative z-20 animate-fade-in border-t border-slate-400 dark:border-white/20 bg-[rgb(var(--color-bg-surface-inset))] ${className}`}
    >
      {/* On a phone the controls drop to a line of their own under the target,
          so the words keep the width beside the icon rather than wrapping into
          a column three words wide. */}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 pl-5 pr-3 sm:pl-7 sm:pr-4 py-3">
        <span className="p-1.5 rounded-lg shrink-0 ring-1 ring-inset ring-current text-slate-800 dark:text-slate-200">
          <Target className="w-4 h-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 basis-0">
          <h3
            id={headingId}
            className="font-bold text-sm sm:text-base text-slate-900 dark:text-white"
          >
            Attempt {mine.length + 1}: aim for{' '}
            <span className={`font-mono tabular-nums ${targetConfig.text}`}>
              {guidance.targetMark}/{prompt.totalMarks}
            </span>
          </h3>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            Attempt {from.attemptNumber} earned{' '}
            <span className={`font-mono font-semibold tabular-nums ${fromConfig.text}`}>
              {from.result.overallMark}/{prompt.totalMarks}
            </span>
            . Rewrite in your own words.
          </p>
        </div>
        <div className="flex items-center gap-2 ml-auto max-sm:ml-0 max-sm:basis-full max-sm:justify-between sm:-mt-1 sm:-mr-1">
          <button
            type="button"
            onClick={() => setDetailsOpen((open) => !open)}
            aria-expanded={detailsOpen}
            aria-controls={panelId}
            className={`${SECONDARY_ACTION} shrink-0`}
          >
            What to work on
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-300 motion-reduce:transition-none ${
                detailsOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={onEndTryAgain}
            aria-label="Hide the Try again guidance"
            className="min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {detailsOpen && (
        // It opens over the writing area rather than in the flow. In the flow it took
        // the card's height, and the footer and Evaluate were pushed out of the
        // card. Over the writing area it covers the page only while it is open. The
        // strip carries z-20 itself: its fade-in makes it a stacking context, and the
        // writing body, which comes after it, would otherwise paint over the panel.
        <div
          id={panelId}
          className="absolute inset-x-0 top-full z-20 flex flex-col gap-4 pl-5 pr-3 sm:pl-7 sm:pr-4 py-4 border-b border-slate-400 dark:border-white/20 bg-[rgb(var(--color-bg-surface-elevated))] shadow-xl"
        >
          {/* The criteria and the marker's asks can run long on a six-criterion
              question, so they scroll inside the strip rather than pushing the
              writing area out of the card. */}
          <div className="max-h-48 overflow-y-auto pr-1 flex flex-col gap-4">
            {guidance.quickTip && !feedbackLocked && (
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 border-l-2 border-slate-500 dark:border-white/40 pl-3">
                {renderFormattedText(guidance.quickTip, prompt.keywords, prompt.verb)}
              </p>
            )}

            {workCount > 0 && (
              <div>
                <h4 className="t-label text-slate-800 dark:text-slate-200 mb-2">
                  Criteria with marks still to earn
                </h4>
                <ul className="flex flex-col gap-2">
                  {guidance.focus.map((c, i) => (
                    <li
                      key={i}
                      className="rounded-xl border border-slate-400 dark:border-white/20 bg-surface px-3 py-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {c.criterion}
                        </p>
                        <span className="font-mono text-sm tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                          {c.mark}/{c.maxMark}
                          <span className="sr-only">
                            , {marksLabel(c.shortfall)} still available
                          </span>
                        </span>
                      </div>
                      {!feedbackLocked && c.feedback && (
                        <p className="mt-1 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                          {renderFormattedText(c.feedback, prompt.keywords, prompt.verb)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!feedbackLocked && guidance.improvements.length > 0 && (
              <div>
                <h4 className="t-label text-slate-800 dark:text-slate-200 mb-2">
                  What the marker asked for
                </h4>
                <ul className="list-disc pl-5 flex flex-col gap-1 text-sm text-slate-800 dark:text-slate-200">
                  {guidance.improvements.slice(0, 4).map((item, i) => (
                    <li key={i}>{renderFormattedText(item, prompt.keywords, prompt.verb)}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onOpenHistory} className={SECONDARY_ACTION}>
              <History className="w-4 h-4" aria-hidden="true" />
              See previous answer and feedback
            </button>
            {onStartBlank && (
              <button type="button" onClick={onStartBlank} className={SECONDARY_ACTION}>
                <Eraser className="w-4 h-4" aria-hidden="true" />
                Start from a blank page
              </button>
            )}
            <span className="text-xs text-slate-600 dark:text-slate-400 sm:ml-1">
              Your earlier answer and feedback stay saved.
            </span>
          </div>
        </div>
      )}
    </section>
  );
};

export default TryAgainBrief;
