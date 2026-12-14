import React, { useId, useMemo } from 'react';
import { Eraser, History, RotateCcw, Target, X } from 'lucide-react';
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
  /** The retry under way, if any. */
  tryAgain: TryAgainContext | null;
  /** The plan withholds the per-criterion prose; marks and headings only. */
  feedbackLocked: boolean;
  onStartTryAgain: () => void;
  onEndTryAgain: () => void;
  onOpenHistory: () => void;
  /** Clears the draft so the student rewrites from nothing. Undoable by the caller. */
  onStartBlank?: () => void;
  className?: string;
}

/**
 * The guidance a student rewrites against, kept beside the editor.
 *
 * Once a student chooses Try again, the feedback modal closes and the draft is
 * theirs again. This brief carries what the marker said they were missing, the
 * mark they are going for and the criteria that still have marks to give, so
 * they rewrite in their own words instead of copying a model answer. It never
 * shows the AI rewrite: that is what makes the next attempt independent.
 *
 * Without a retry under way it folds to one line: the last mark and a way back
 * into the attempts.
 */
const TryAgainBrief: React.FC<TryAgainBriefProps> = ({
  prompt,
  attempts,
  tryAgain,
  feedbackLocked,
  onStartTryAgain,
  onEndTryAgain,
  onOpenHistory,
  onStartBlank,
  className = '',
}) => {
  const headingId = useId();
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

  if (!latest || !from || !guidance) return null;

  const latestConfig = getBandConfig(latest.result.overallBand);
  const atFullMarks = latest.result.overallMark >= prompt.totalMarks;

  if (!active) {
    return (
      <div
        className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-slate-500 dark:border-white/25 bg-surface-elevated px-4 py-2.5 ${className}`}
      >
        <span className="text-sm text-slate-800 dark:text-slate-200">
          Attempt {latest.attemptNumber} marked{' '}
          <span className={`font-mono font-bold tabular-nums ${latestConfig.text}`}>
            {latest.result.overallMark}/{prompt.totalMarks}
          </span>
        </span>
        <span className="ml-auto flex flex-wrap gap-2">
          <button type="button" onClick={onOpenHistory} className={SECONDARY_ACTION}>
            <History className="w-4 h-4" aria-hidden="true" />
            {mine.length > 1 ? `All ${mine.length} attempts` : 'See feedback'}
          </button>
          {!atFullMarks && (
            <button type="button" onClick={onStartTryAgain} className={SECONDARY_ACTION}>
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Try again
            </button>
          )}
        </span>
      </div>
    );
  }

  const targetBand = getBandForMark(
    guidance.targetMark,
    prompt.totalMarks,
    getCommandTermInfo(prompt.verb).tier
  );
  const targetConfig = getBandConfig(targetBand);
  const fromConfig = getBandConfig(from.result.overallBand);

  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-surface border border-slate-500 dark:border-white/30 bg-surface-elevated p-4 sm:p-5 flex flex-col gap-4 animate-fade-in ${className}`}
    >
      <div className="flex items-start gap-3">
        <span className="p-1.5 rounded-lg shrink-0 ring-1 ring-inset ring-current text-slate-800 dark:text-slate-200">
          <Target className="w-4 h-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="font-bold text-base text-slate-900 dark:text-white">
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
            . Rewrite in your own words, using what the marker said below. Your earlier answer and
            feedback stay saved.
          </p>
        </div>
        <button
          type="button"
          onClick={onEndTryAgain}
          aria-label="Hide the Try again guidance"
          className="min-h-11 min-w-11 -mt-2 -mr-2 flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-surface-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {guidance.quickTip && !feedbackLocked && (
        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 border-l-2 border-slate-500 dark:border-white/40 pl-3">
          {renderFormattedText(guidance.quickTip, prompt.keywords, prompt.verb)}
        </p>
      )}

      {guidance.focus.length > 0 && (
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
                    <span className="sr-only">, {marksLabel(c.shortfall)} still available</span>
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

      <div className="flex flex-wrap gap-2">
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
      </div>
    </section>
  );
};

export default TryAgainBrief;
