import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { History, RotateCcw, X } from 'lucide-react';
import type { Prompt } from '../types';
import type { JournalAttempt } from '../services/attemptJournal';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import { getBandConfig, renderFormattedText } from '../utils/renderUtils';
import { marksLabel } from '../utils/marksLabel';
import { compareAttempts } from '../utils/attemptProgress';
import AssistanceBadge from './feedback/AssistanceBadge';
import { CriterionMeter } from './feedback/FeedbackPieces';
import { PRIMARY_ACTION, NEUTRAL_PRIMARY, SECONDARY_ACTION } from './feedback/feedbackChrome';

interface AttemptHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  prompt: Prompt;
  /** Oldest first. */
  attempts: JournalAttempt[];
  /** The plan withholds the per-criterion prose; marks only. */
  feedbackLocked: boolean;
  /** Start a Try again from the chosen attempt's feedback. Absent in Exam Mode. */
  onTryAgainFrom?: (attemptId: string) => void;
}

const formatWhen = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-AU', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
};

/**
 * Every attempt at one question, as submitted, with the feedback each one got.
 *
 * The list on the left is the student's progression in marks; choosing an attempt
 * shows exactly what they wrote and what the marker said, so nothing is lost when
 * they try again. Each attempt says whether it was their own wording or leaned on
 * an AI version. Nothing here edits a draft: "Try again from this feedback" only
 * puts that attempt's guidance beside the editor.
 */
const AttemptHistoryModal: React.FC<AttemptHistoryModalProps> = ({
  isOpen,
  onClose,
  prompt,
  attempts,
  feedbackLocked,
  onTryAgainFrom,
}) => {
  const newestFirst = useMemo(() => [...attempts].reverse(), [attempts]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    if (isOpen) setSelectedId(newestFirst[0]?.id ?? null);
    // Re-pick only on opening: a new attempt arriving must not move the reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEscapeKey(isOpen, onClose);
  useScrollLock(isOpen);
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);

  const selected = newestFirst.find((a) => a.id === selectedId) ?? newestFirst[0];
  const selectedIndex = selected ? attempts.findIndex((a) => a.id === selected.id) : -1;
  const before = selectedIndex > 0 ? attempts[selectedIndex - 1] : null;
  const comparison = useMemo(
    () =>
      selected && before
        ? compareAttempts(before.result, selected.result, prompt.totalMarks)
        : null,
    [selected, before, prompt.totalMarks]
  );

  if (!isOpen || typeof document === 'undefined') return null;

  const first = attempts[0];
  const best = attempts.reduce<JournalAttempt | null>(
    (top, a) => (!top || a.result.overallMark > top.result.overallMark ? a : top),
    null
  );

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Your attempts at this question"
      className="fixed inset-0 z-modal bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-6xl max-h-[92vh] flex flex-col bg-surface rounded-surface border border-slate-500 dark:border-white/30 overflow-hidden animate-fade-in-up">
        <div className="shrink-0 flex items-center gap-3 px-5 sm:px-6 py-4 border-b border-slate-500 dark:border-white/30 bg-surface-elevated">
          <History className="w-5 h-5 text-slate-700 dark:text-slate-300" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="font-bold text-lg text-slate-900 dark:text-white">Your attempts</h2>
            <p className="text-xs text-slate-700 dark:text-slate-300 truncate">
              {prompt.verb} · {marksLabel(prompt.totalMarks)}
              {first && best && attempts.length > 1 && (
                <>
                  {' · '}started at {first.result.overallMark}/{prompt.totalMarks}, best{' '}
                  {best.result.overallMark}/{prompt.totalMarks}
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close attempt history"
            className="min-h-11 min-w-11 flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-surface-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {attempts.length === 0 ? (
          <p className="p-8 text-sm text-slate-700 dark:text-slate-300">
            No attempts at this question have been marked on this device yet.
          </p>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col md:flex-row">
            {/* The progression. A list of buttons, newest first, each its mark. */}
            <nav
              aria-label="Attempts"
              className="shrink-0 md:w-64 max-md:max-h-48 overflow-y-auto border-b md:border-b-0 md:border-r border-slate-500 dark:border-white/30 p-3"
            >
              <ul className="flex md:flex-col gap-2 max-md:overflow-x-auto">
                {newestFirst.map((a) => {
                  const config = getBandConfig(a.result.overallBand);
                  const active = a.id === selected?.id;
                  return (
                    <li key={a.id} className="shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedId(a.id)}
                        aria-current={active ? 'true' : undefined}
                        className={`w-full text-left rounded-xl border px-3 py-2.5 flex items-center gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60 ${
                          active
                            ? `${config.border} ${config.bg}`
                            : 'border-slate-400 dark:border-white/20 hover:bg-surface-inset'
                        }`}
                      >
                        <span
                          className={`font-mono font-bold tabular-nums text-base ${config.text}`}
                        >
                          {a.result.overallMark}/{a.totalMarks}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                            Attempt {a.attemptNumber}
                          </span>
                          <span className="block text-xs text-slate-700 dark:text-slate-300">
                            {formatWhen(a.at)}
                            {a.assisted ? ' · AI-assisted' : ''}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            {selected && (
              <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 flex flex-col gap-6">
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">
                    Attempt {selected.attemptNumber}: {selected.result.overallMark}/
                    {selected.totalMarks}, Band {selected.result.overallBand}
                  </h3>
                  <AssistanceBadge assisted={selected.assisted} aiShare={selected.aiShare} />
                  {selected.writingMode === 'exam' && (
                    <span className="t-label px-2 py-1 rounded-lg border border-slate-500 text-slate-800 dark:border-white/40 dark:text-slate-200">
                      Exam Mode
                    </span>
                  )}
                  {comparison && (
                    <span className="text-sm text-slate-700 dark:text-slate-300">
                      {comparison.markDelta === 0
                        ? `Same mark as attempt ${before?.attemptNumber}`
                        : `${comparison.markDelta > 0 ? '+' : '−'}${marksLabel(
                            Math.abs(comparison.markDelta)
                          )} on attempt ${before?.attemptNumber}`}
                      {comparison.newlyMetCount > 0 &&
                        ` · ${comparison.newlyMetCount} criterion${
                          comparison.newlyMetCount === 1 ? '' : 'a'
                        } newly met`}
                    </span>
                  )}
                </div>

                <section>
                  <h4 className="t-label text-slate-800 dark:text-slate-200 mb-2">
                    Your response, as submitted · {selected.wordCount} words
                  </h4>
                  <div className="rounded-xl border border-slate-400 dark:border-white/20 bg-surface-inset p-4 font-serif leading-relaxed whitespace-pre-line text-slate-800 dark:text-slate-200">
                    {selected.draft}
                  </div>
                </section>

                <section>
                  <h4 className="t-label text-slate-800 dark:text-slate-200 mb-2">
                    Marker&rsquo;s commentary
                  </h4>
                  <div className="font-serif leading-relaxed text-slate-800 dark:text-slate-200">
                    {renderFormattedText(
                      selected.result.overallFeedback,
                      prompt.keywords,
                      prompt.verb
                    )}
                  </div>
                </section>

                {selected.result.criteria?.length > 0 && (
                  <section>
                    <h4 className="t-label text-slate-800 dark:text-slate-200 mb-2">Criteria</h4>
                    <ul className="flex flex-col gap-3">
                      {selected.result.criteria.map((c, i) => {
                        const change = comparison?.criteria[i];
                        return (
                          <li
                            key={i}
                            className="rounded-xl border border-slate-400 dark:border-white/20 p-4"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {c.criterion}
                              </p>
                              <span className="font-mono text-sm tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                {change &&
                                change.previousMark !== null &&
                                change.previousMark !== c.mark
                                  ? `${change.previousMark} → `
                                  : ''}
                                {c.mark}/{c.maxMark}
                              </span>
                            </div>
                            <div className="mt-2">
                              <CriterionMeter mark={c.mark} maxMark={c.maxMark} />
                            </div>
                            {!feedbackLocked && c.feedback && (
                              <p className="mt-2 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                                {renderFormattedText(c.feedback, prompt.keywords, prompt.verb)}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                {!feedbackLocked && selected.result.improvements?.length > 0 && (
                  <section>
                    <h4 className="t-label text-slate-800 dark:text-slate-200 mb-2">
                      What the marker asked for
                    </h4>
                    <ul className="list-disc pl-5 flex flex-col gap-1.5 text-sm text-slate-800 dark:text-slate-200">
                      {selected.result.improvements.map((item, i) => (
                        <li key={i}>{renderFormattedText(item, prompt.keywords, prompt.verb)}</li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-500 dark:border-white/30 bg-surface-elevated">
          <p className="t-label mr-auto text-slate-700 dark:text-slate-300 max-sm:hidden">
            Kept on this device.
          </p>
          <button type="button" onClick={onClose} className={SECONDARY_ACTION}>
            Close
          </button>
          {onTryAgainFrom && selected && selected.result.overallMark < selected.totalMarks && (
            <button
              type="button"
              onClick={() => {
                onTryAgainFrom(selected.id);
                onClose();
              }}
              className={`${PRIMARY_ACTION} ${NEUTRAL_PRIMARY}`}
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Try again from this feedback
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default AttemptHistoryModal;
