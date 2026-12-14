import React, { useEffect, useMemo, useRef } from 'react';
import { PenLine } from 'lucide-react';
import type { EvaluationResult, Prompt } from '../../types';
import { paragraphsOf, type EvidenceMap } from '../../utils/evidenceMatch';
import { renderFormattedText, renderHighlightedText } from '../../utils/renderUtils';
import { FEEDBACK_CARD, FEEDBACK_HEADING, FEEDBACK_TILE } from './feedbackChrome';

interface AnnotatedResponseProps {
  answer: string;
  prompt: Prompt;
  criteria: EvaluationResult['criteria'];
  evidence: EvidenceMap;
  /** The criterion whose passages are picked out, or null for all of them. */
  selected: number | null;
  onSelect: (index: number | null) => void;
  /** Bumped to bring the selected criterion's first passage into view. */
  scrollRequest?: number;
  feedbackLocked: boolean;
  wordCount: number;
  title: string;
  className?: string;
}

const MARK_BASE =
  'rounded-[0.3em] px-0.5 -mx-0.5 cursor-pointer transition-colors box-decoration-clone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700 dark:focus-visible:ring-sky-300';
const MARK_ON =
  'bg-sky-200 text-slate-950 ring-1 ring-sky-700 dark:bg-sky-400/35 dark:text-white dark:ring-sky-300';
const MARK_IDLE =
  'bg-sky-100 text-inherit underline decoration-sky-700/60 decoration-1 underline-offset-2 dark:bg-sky-400/15 dark:decoration-sky-300/60';

/**
 * The student's response with the marker's evidence marked in it.
 *
 * Every passage a criterion's mark rests on is highlighted, with the numbers of
 * the criteria it earned. Choosing a criterion picks out its passages; choosing
 * a passage chooses its criterion and shows what that criterion still needs, so
 * the student can see what in their own words earned a mark and where a mark
 * has nothing to rest on. Paragraphs are numbered for a long response, and from
 * `lg` the criteria sit in a column beside the text that stays in view as it
 * scrolls.
 */
const AnnotatedResponse: React.FC<AnnotatedResponseProps> = ({
  answer,
  prompt,
  criteria,
  evidence,
  selected,
  onSelect,
  scrollRequest = 0,
  feedbackLocked,
  wordCount,
  title,
  className = '',
}) => {
  const textRef = useRef<HTMLDivElement>(null);
  const paragraphs = useMemo(() => paragraphsOf(answer, evidence), [answer, evidence]);
  const numbered = paragraphs.length > 1;

  useEffect(() => {
    if (!scrollRequest || selected === null) return;
    const first = textRef.current?.querySelector<HTMLElement>(`[data-criteria~="${selected}"]`);
    if (!first) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    first.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    first.focus({ preventScroll: true });
  }, [scrollRequest, selected]);

  const chosen = selected !== null ? criteria[selected] : null;

  return (
    <section
      id="report-response"
      data-report="response"
      className={`${FEEDBACK_CARD} overflow-hidden scroll-mt-20 ${className}`}
    >
      <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-500 dark:border-white/40 band-header-strip bg-surface-elevated">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`${FEEDBACK_TILE} bg-slate-200/70 dark:bg-white/10 text-slate-700 dark:text-slate-300`}
          >
            <PenLine className="w-4 h-4" aria-hidden="true" />
          </div>
          <h3 className={FEEDBACK_HEADING}>{title}</h3>
        </div>
        <span className="t-label text-slate-600 dark:text-slate-400">
          {wordCount} words · as submitted
          {numbered ? ` · ${paragraphs.length} paragraphs` : ''}
        </span>
      </div>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div
          ref={textRef}
          className="p-6 sm:p-8 font-serif leading-relaxed text-slate-700 dark:text-slate-300 flex flex-col gap-4"
        >
          {paragraphs.map((p) => (
            <div key={p.number} className={numbered ? 'flex gap-3' : undefined}>
              {numbered && (
                <span
                  className="font-sans text-xs tabular-nums text-slate-500 dark:text-slate-400 pt-1 w-6 shrink-0 text-right select-none"
                  aria-label={`Paragraph ${p.number}`}
                >
                  ¶{p.number}
                </span>
              )}
              <p className="whitespace-pre-line min-w-0">
                {p.segments.map((s) => {
                  if (s.criteria.length === 0) {
                    return (
                      <React.Fragment key={s.start}>
                        {renderHighlightedText(s.text, prompt.keywords, prompt.verb)}
                      </React.Fragment>
                    );
                  }
                  const on = selected !== null && s.criteria.includes(selected);
                  const dim = selected !== null && !on;
                  const label = s.criteria.map((i) => i + 1).join(', ');
                  return (
                    <mark
                      key={s.start}
                      tabIndex={0}
                      role="button"
                      aria-pressed={on}
                      aria-label={`${s.text.trim()} — evidence for criterion ${label}`}
                      data-criteria={s.criteria.join(' ')}
                      onClick={() => onSelect(on ? null : s.criteria[0])}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelect(on ? null : s.criteria[0]);
                        }
                      }}
                      className={`${MARK_BASE} ${on ? MARK_ON : MARK_IDLE} ${dim ? 'opacity-60' : ''}`}
                    >
                      {renderHighlightedText(s.text, prompt.keywords, prompt.verb, true)}
                      <sup className="font-sans text-[10px] font-bold ml-0.5 text-sky-900 dark:text-sky-200">
                        {label}
                      </sup>
                    </mark>
                  );
                })}
              </p>
            </div>
          ))}
        </div>

        {/* The criteria beside the text. Sticky from lg so they stay in view down a
            long response; above the text on a phone. */}
        <aside
          aria-label="Criteria and their evidence"
          className="border-t lg:border-t-0 lg:border-l border-slate-400 dark:border-white/20 bg-surface-inset/50 p-4 sm:p-5 max-lg:order-first"
        >
          <div className="lg:sticky lg:top-16 flex flex-col gap-2">
            <p className="t-label text-slate-700 dark:text-slate-300">
              Choose a criterion to see its evidence
            </p>
            <ul className="flex flex-col gap-1.5">
              {criteria.map((c, i) => {
                const n = evidence.found[i] ?? 0;
                const on = selected === i;
                const none = evidence.asked[i] && n === 0;
                return (
                  <li key={i}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => onSelect(on ? null : i)}
                      className={`w-full text-left rounded-lg border px-3 py-2 text-sm flex items-start gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60 ${
                        on
                          ? 'border-sky-700 bg-sky-50 dark:border-sky-300 dark:bg-sky-400/10'
                          : 'border-slate-400 dark:border-white/20 hover:bg-surface-inset'
                      }`}
                    >
                      <span className="font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {i + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-slate-900 dark:text-slate-100 leading-snug line-clamp-2">
                          {c.criterion}
                        </span>
                        <span
                          className={`block text-xs ${
                            none
                              ? 'font-semibold text-amber-900 dark:text-amber-200'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {none ? 'No evidence found' : `${n} ${n === 1 ? 'passage' : 'passages'}`}
                          {evidence.paragraphs[i]?.length
                            ? ` · ¶${evidence.paragraphs[i].join(', ¶')}`
                            : ''}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-xs text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {c.mark}/{c.maxMark}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {chosen && !feedbackLocked && (
              <div
                aria-live="polite"
                className="mt-2 rounded-lg border border-slate-400 dark:border-white/20 bg-surface p-3 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300 flex flex-col gap-1.5"
              >
                <p>{renderFormattedText(chosen.feedback, prompt.keywords, prompt.verb)}</p>
                {chosen.mark < chosen.maxMark && chosen.missing && (
                  <p>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Missing:{' '}
                    </span>
                    {chosen.missing}
                  </p>
                )}
                {chosen.mark < chosen.maxMark && chosen.nextStep && (
                  <p>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      To earn the next mark:{' '}
                    </span>
                    {chosen.nextStep}
                  </p>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
};

export default AnnotatedResponse;
