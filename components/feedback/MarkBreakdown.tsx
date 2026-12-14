import React, { useId } from 'react';
import { Calculator, AlertTriangle } from 'lucide-react';
import type { EvaluationResult, Prompt } from '../../types';
import type { ReportLevels } from '../../utils/reportLevels';
import { getBandConfig } from '../../utils/renderUtils';
import { FEEDBACK_CARD_NEUTRAL } from './feedbackChrome';

/**
 * How the mark, the improved version and the marking guide relate. Pure, so
 * the rules are tested without a render.
 */
export interface MarkConsistency {
  criteriaMark: number;
  criteriaMax: number;
  /** The criteria divide the paper's marks between them, so they add up to the mark. */
  additive: boolean;
  /** Only when additive: whether the criteria's marks sum to the overall mark. */
  sumsToMark: boolean;
  /** Whether the stored band is the one the marking guide gives this mark. */
  bandMatchesGuide: boolean;
  /** The improved version, when there is one: whether it sits above the mark and within the paper. */
  rewriteStepsUp: boolean | null;
}

export const markConsistency = (
  result: Pick<EvaluationResult, 'overallMark' | 'overallBand' | 'criteria'>,
  totalMarks: number,
  levels: ReportLevels
): MarkConsistency => {
  const criteria = result.criteria ?? [];
  const criteriaMark = criteria.reduce((s, c) => s + c.mark, 0);
  const criteriaMax = criteria.reduce((s, c) => s + c.maxMark, 0);
  const additive = criteria.length > 0 && criteriaMax === totalMarks;
  return {
    criteriaMark,
    criteriaMax,
    additive,
    sumsToMark: additive && criteriaMark === result.overallMark,
    bandMatchesGuide: result.overallBand === levels.you.band,
    rewriteStepsUp:
      levels.next && levels.next.isRewrite
        ? levels.next.mark > levels.you.mark && levels.next.mark <= totalMarks
        : null,
  };
};

interface MarkBreakdownProps {
  result: EvaluationResult;
  prompt: Prompt;
  levels: ReportLevels;
  className?: string;
}

/**
 * "How your mark adds up": the criteria's marks summed to the overall mark,
 * the band the marking guide gives that mark, and the level the improved
 * version reaches. One place where the student can see the figures agree,
 * and a plain note where a stored result's figures do not.
 */
const MarkBreakdown: React.FC<MarkBreakdownProps> = ({
  result,
  prompt,
  levels,
  className = '',
}) => {
  const headingId = useId();
  const check = markConsistency(result, prompt.totalMarks, levels);
  const criteria = result.criteria ?? [];
  if (criteria.length === 0) return null;
  const you = getBandConfig(levels.you.band);
  const next = levels.next ? getBandConfig(levels.next.band) : null;
  const mismatch =
    (check.additive && !check.sumsToMark) ||
    !check.bandMatchesGuide ||
    check.rewriteStepsUp === false;

  return (
    <section
      aria-labelledby={headingId}
      data-report="breakdown"
      className={`${FEEDBACK_CARD_NEUTRAL} p-4 sm:p-5 ${className}`}
    >
      <h3
        id={headingId}
        className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white"
      >
        <Calculator className="w-4 h-4 text-slate-700 dark:text-slate-300" aria-hidden="true" />
        How your mark adds up
      </h3>
      <ul className="mt-3 flex flex-col gap-1 text-sm">
        {criteria.map((c, i) => (
          <li key={i} className="flex items-baseline justify-between gap-3">
            <span className="text-slate-700 dark:text-slate-300 truncate">
              <span className="tabular-nums mr-1.5">{i + 1}</span>
              {c.criterion}
            </span>
            <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {c.mark}/{c.maxMark}
            </span>
          </li>
        ))}
      </ul>
      <dl className="mt-3 pt-3 border-t border-slate-400 dark:border-white/20 grid gap-1.5 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-slate-700 dark:text-slate-300">
            {check.additive ? 'Total' : 'Overall mark'}
          </dt>
          <dd className={`font-mono font-bold tabular-nums ${you.text}`}>
            {result.overallMark}/{prompt.totalMarks}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-slate-700 dark:text-slate-300">Marking guide band</dt>
          <dd className={`font-semibold ${you.text}`}>Band {levels.you.band}</dd>
        </div>
        {levels.next && next && (
          <div className="flex justify-between gap-3">
            <dt className="text-slate-700 dark:text-slate-300">
              {levels.next.isRewrite ? 'Improved version' : 'Next level'}
            </dt>
            <dd className={`font-mono tabular-nums ${next.text}`}>
              {levels.next.mark}/{prompt.totalMarks}, Band {levels.next.band}
            </dd>
          </div>
        )}
      </dl>
      {!check.additive && (
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
          These criteria judge the response as a whole, so the mark is a best fit, not a sum.
        </p>
      )}
      {mismatch && (
        <p
          role="note"
          className="mt-3 flex items-start gap-2 text-xs font-medium text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          Some figures in this result do not line up with the marking guide. Ask your teacher to
          check the mark.
        </p>
      )}
    </section>
  );
};

export default MarkBreakdown;
