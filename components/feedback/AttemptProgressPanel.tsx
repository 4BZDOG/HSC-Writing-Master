import React, { useId, useMemo } from 'react';
import { ArrowRight, History, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import type { Prompt } from '../../types';
import type { JournalAttempt } from '../../services/attemptJournal';
import { compareAttempts, type CriterionChange } from '../../utils/attemptProgress';
import { getBandConfig, renderFormattedText } from '../../utils/renderUtils';
import { marksLabel } from '../../utils/marksLabel';
import { SectionHeading } from './FeedbackPieces';
import { FEEDBACK_CARD_NEUTRAL, SECONDARY_ACTION } from './feedbackChrome';
import AssistanceBadge from './AssistanceBadge';

interface AttemptProgressPanelProps {
  current: JournalAttempt;
  previous: JournalAttempt;
  /** Every attempt at this question, oldest first, for the mark trail. */
  history: JournalAttempt[];
  prompt: Prompt;
  /** The plan withholds the per-criterion prose; only the marks are shown. */
  feedbackLocked: boolean;
  onOpenHistory?: () => void;
  className?: string;
}

const MOVEMENT_LABEL: Record<CriterionChange['movement'], string> = {
  met: 'Now met',
  improved: 'Improved',
  held: 'Still met',
  unchanged: 'No change',
  dropped: 'Lost ground',
  new: 'New criterion',
};

const MarkChip: React.FC<{ mark: number; total: number; band: number; label: string }> = ({
  mark,
  total,
  band,
  label,
}) => {
  const config = getBandConfig(band);
  return (
    <span
      className={`inline-flex items-baseline gap-1.5 px-2.5 py-1 rounded-lg border ${config.border} ${config.bg}`}
      aria-label={`${label}: ${mark} out of ${total}, Band ${band}`}
    >
      <span className={`font-mono font-bold text-lg tabular-nums ${config.text}`}>
        {mark}
        <span className="text-sm opacity-80">/{total}</span>
      </span>
      <span className={`t-label ${config.text}`}>Band {band}</span>
    </span>
  );
};

const ChangeRow: React.FC<{
  change: CriterionChange;
  prompt: Prompt;
  feedbackLocked: boolean;
}> = ({ change, prompt, feedbackLocked }) => {
  const up = change.movement === 'met' || change.movement === 'improved';
  return (
    <li className="flex gap-3 min-w-0">
      <span
        aria-hidden="true"
        className={`mt-0.5 w-6 h-6 shrink-0 rounded-full flex items-center justify-center ${
          up
            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
            : 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300'
        }`}
      >
        {up ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
          {change.criterion}
        </p>
        <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300">
          <span className="font-semibold">{MOVEMENT_LABEL[change.movement]}</span>
          {' · '}
          <span className="font-mono tabular-nums">
            {change.previousMark ?? '–'} → {change.mark}/{change.maxMark}
          </span>
        </p>
        {!feedbackLocked && change.feedback && (
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
            {renderFormattedText(change.feedback, prompt.keywords, prompt.verb)}
          </p>
        )}
      </div>
    </li>
  );
};

/**
 * "Since your last attempt": the mark then and now, the criteria the new
 * attempt satisfied and what the marker said earned them, and any ground lost.
 *
 * It sits at the top of the report on a second or later attempt, because the
 * first question a student asks of a resubmission is "did it work, and why".
 * The criteria are paired by name (see `matchCriteria`), so a criterion the
 * marker worded differently this time shows as new rather than as a false gain.
 */
const AttemptProgressPanel: React.FC<AttemptProgressPanelProps> = ({
  current,
  previous,
  history,
  prompt,
  feedbackLocked,
  onOpenHistory,
  className = '',
}) => {
  const comparison = useMemo(
    () => compareAttempts(previous.result, current.result, prompt.totalMarks),
    [previous, current, prompt.totalMarks]
  );
  // The trail of marks across every attempt, ending at this one. The journal
  // may not have stored this attempt yet when the report opens, so it is added.
  const trail = useMemo(() => {
    const rows = history.filter((a) => a.id !== current.id);
    return [...rows, current].slice(-6);
  }, [history, current]);

  const headingId = useId();
  const { markDelta } = comparison;
  const headline =
    markDelta > 0
      ? `Up ${marksLabel(markDelta)} since attempt ${previous.attemptNumber}`
      : markDelta < 0
        ? `Down ${marksLabel(-markDelta)} since attempt ${previous.attemptNumber}`
        : `The same mark as attempt ${previous.attemptNumber}`;
  const DeltaIcon = markDelta > 0 ? TrendingUp : markDelta < 0 ? TrendingDown : Minus;

  return (
    <section className={className} aria-labelledby={headingId} data-report="progress">
      <SectionHeading icon={History} label="Since your last attempt" />
      <div className={`${FEEDBACK_CARD_NEUTRAL} p-5 sm:p-6 flex flex-col gap-5`}>
        <div className="flex flex-wrap items-center gap-3">
          <MarkChip
            mark={comparison.previousMark}
            total={prompt.totalMarks}
            band={comparison.previousBand}
            label={`Attempt ${previous.attemptNumber}`}
          />
          <ArrowRight className="w-4 h-4 text-slate-500" aria-hidden="true" />
          <MarkChip
            mark={comparison.mark}
            total={prompt.totalMarks}
            band={comparison.band}
            label={`Attempt ${current.attemptNumber}`}
          />
          <p
            id={headingId}
            className={`flex items-center gap-1.5 font-bold text-base ${
              markDelta > 0
                ? 'text-emerald-700 dark:text-emerald-300'
                : markDelta < 0
                  ? 'text-rose-700 dark:text-rose-300'
                  : 'text-slate-800 dark:text-slate-200'
            }`}
          >
            <DeltaIcon className="w-4 h-4" aria-hidden="true" />
            {headline}
          </p>
          <AssistanceBadge
            assisted={current.assisted}
            aiShare={current.aiShare}
            className="sm:ml-auto"
          />
        </div>

        {trail.length > 2 && (
          <p className="text-xs text-slate-700 dark:text-slate-300">
            <span className="t-label mr-2">Your marks on this question</span>
            <span className="font-mono tabular-nums">
              {trail.map((a) => `${a.result.overallMark}`).join(' → ')}
            </span>
            <span className="font-mono"> /{prompt.totalMarks}</span>
          </p>
        )}

        {comparison.gains.length > 0 && (
          <div>
            <h4 className="t-label text-slate-800 dark:text-slate-200 mb-3">
              {comparison.newlyMetCount > 0
                ? `What earned the extra ${comparison.markDelta > 1 ? 'marks' : 'mark'}`
                : 'Where you gained ground'}
            </h4>
            <ul className="flex flex-col gap-3">
              {comparison.gains.map((c) => (
                <ChangeRow
                  key={c.criterion}
                  change={c}
                  prompt={prompt}
                  feedbackLocked={feedbackLocked}
                />
              ))}
            </ul>
          </div>
        )}

        {comparison.losses.length > 0 && (
          <div>
            <h4 className="t-label text-slate-800 dark:text-slate-200 mb-3">
              Where the rewrite lost ground
            </h4>
            <ul className="flex flex-col gap-3">
              {comparison.losses.map((c) => (
                <ChangeRow
                  key={c.criterion}
                  change={c}
                  prompt={prompt}
                  feedbackLocked={feedbackLocked}
                />
              ))}
            </ul>
          </div>
        )}

        {comparison.gains.length === 0 && comparison.losses.length === 0 && (
          <p className="text-sm text-slate-700 dark:text-slate-300">
            No criterion moved this time. The criteria breakdown below says what each one still
            needs.
          </p>
        )}

        {onOpenHistory && (
          <div>
            <button type="button" onClick={onOpenHistory} className={SECONDARY_ACTION}>
              <History className="w-4 h-4" aria-hidden="true" />
              Compare all attempts
            </button>
          </div>
        )}
      </div>
    </section>
  );
};

export default AttemptProgressPanel;
