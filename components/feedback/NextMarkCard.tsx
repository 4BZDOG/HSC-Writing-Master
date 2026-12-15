import React, { useId } from 'react';
import { Crosshair, FileSearch } from 'lucide-react';
import type { EvaluationResult, Prompt } from '../../types';
import type { ReportLevels } from '../../utils/reportLevels';
import type { EvidenceMap } from '../../utils/evidenceMatch';
import { getBandConfig, renderFormattedText, renderHighlightedText } from '../../utils/renderUtils';
import { marksLabel } from '../../utils/marksLabel';
import { nextVars, ruleVars } from '../../utils/reportLevels';
import { promptBandForMark } from '../../utils/guideBands';
import { PlusLockChip } from '../UpgradeModal';
import { FEEDBACK_CARD_NEUTRAL } from './feedbackChrome';

interface NextMarkCardProps {
  result: EvaluationResult;
  prompt: Prompt;
  /** The next level, from the same levels the key and the rewrite are drawn from. */
  next: ReportLevels['next'];
  feedbackLocked: boolean;
  /** Where each criterion's evidence was found in the response, when the marker gave it. */
  evidence?: EvidenceMap | null;
  /** Shows a criterion's passages in the response. */
  onShowCriterion?: (index: number) => void;
  /** How many criteria to list. The rest are in the breakdown. */
  limit?: number;
  className?: string;
}

/** The criteria with marks left to earn, biggest gap first; the marker's order on a tie. */
export const criteriaToWorkOn = (criteria: EvaluationResult['criteria']) =>
  criteria
    .map((c, index) => ({ ...c, index, shortfall: Math.max(0, c.maxMark - c.mark) }))
    .filter((c) => c.shortfall > 0)
    .sort((a, b) => b.shortfall - a.shortfall || a.index - b.index);

/**
 * "What earns the next mark": the report's priority list.
 *
 * The marker's commentary says a great deal; this says the few things that
 * would move the mark, in order. For each criterion with marks still to give
 * it names what the response lacks and the step that would earn the next mark,
 * and says plainly when nothing in the response addressed the criterion at all.
 * Its target is the report's next level, the same one the level key and the
 * improved version show, so the three never disagree about what comes next.
 */
const NextMarkCard: React.FC<NextMarkCardProps> = ({
  result,
  prompt,
  next,
  feedbackLocked,
  evidence,
  onShowCriterion,
  limit = 3,
  className = '',
}) => {
  const headingId = useId();
  if (!next) return null;
  const items = criteriaToWorkOn(result.criteria ?? []);
  if (items.length === 0) return null;
  const shown = items.slice(0, limit);
  const ink = getBandConfig(next.band).text;
  const gap = next.mark - result.overallMark;

  return (
    <section
      id="report-next-mark"
      aria-labelledby={headingId}
      data-report="next-mark"
      style={{ ...nextVars(next.band), ...ruleVars(next.band) } as React.CSSProperties}
      className={`${FEEDBACK_CARD_NEUTRAL} card-rule-left relative overflow-hidden p-5 sm:p-6 scroll-mt-20 ${className}`}
    >
      <div className="flex flex-wrap items-start gap-3">
        <Crosshair className={`w-5 h-5 mt-0.5 shrink-0 ${ink} next-ink`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="font-bold text-base text-slate-900 dark:text-white">
            {next.band > promptBandForMark(prompt, result.overallMark)
              ? `What earns Band ${next.band}`
              : `What earns the next ${gap > 1 ? marksLabel(gap) : 'mark'}`}
          </h3>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            From {result.overallMark}/{prompt.totalMarks} to{' '}
            <span className={`font-semibold ${ink} next-ink`}>
              {next.mark}/{prompt.totalMarks}, Band {next.band}
            </span>
            {next.isRewrite ? ', the level the improved version reaches.' : '.'}
          </p>
        </div>
        {feedbackLocked && <PlusLockChip feature="fullFeedback" />}
      </div>

      <ol className="mt-4 flex flex-col gap-3">
        {shown.map((c) => {
          const noEvidence =
            !feedbackLocked && !!evidence?.asked[c.index] && evidence.found[c.index] === 0;
          const missing = (c.missing || '').trim() || (c.feedback || '').trim();
          const step = (c.nextStep || '').trim();
          return (
            <li
              key={c.index}
              className="rounded-xl border border-slate-400 dark:border-white/20 bg-surface px-4 py-3"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  <span className="tabular-nums text-slate-700 dark:text-slate-300 mr-2">
                    {c.index + 1}
                  </span>
                  {renderHighlightedText(c.criterion, prompt.keywords, prompt.verb)}
                </p>
                <span className="font-mono text-sm tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                  {c.mark}/{c.maxMark}
                  <span className="sr-only">, {marksLabel(c.shortfall)} still available</span>
                </span>
              </div>
              {noEvidence && (
                <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-600/60 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:border-amber-400/50 dark:bg-amber-400/10 dark:text-amber-200">
                  <FileSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  Nothing in your response addresses this yet
                </p>
              )}
              {!feedbackLocked && (missing || step) && (
                <dl className="mt-2 grid gap-1.5 text-[13px] leading-relaxed">
                  {missing && (
                    <div className="flex gap-2">
                      <dt className="font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                        Missing:
                      </dt>
                      <dd className="text-slate-700 dark:text-slate-300">
                        {renderFormattedText(missing, prompt.keywords, prompt.verb)}
                      </dd>
                    </div>
                  )}
                  {step && (
                    <div className="flex gap-2">
                      <dt className="font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                        To earn it:
                      </dt>
                      <dd className="text-slate-700 dark:text-slate-300">
                        {renderFormattedText(step, prompt.keywords, prompt.verb)}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
              {onShowCriterion && !feedbackLocked && (evidence?.found[c.index] ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => onShowCriterion(c.index)}
                  className="mt-2 t-label text-slate-800 dark:text-slate-200 underline underline-offset-2 hover:text-slate-950 dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60 rounded-lg"
                >
                  Show where in your response
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {items.length > shown.length && (
        <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">
          {items.length - shown.length} more{' '}
          {items.length - shown.length === 1 ? 'criterion has' : 'criteria have'} marks to earn. See
          the criteria breakdown.
        </p>
      )}
    </section>
  );
};

export default NextMarkCard;
