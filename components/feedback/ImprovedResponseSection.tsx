import React, { useEffect, useRef } from 'react';
import { ArrowRight, Columns2, RefreshCw, Zap } from 'lucide-react';
import { BandConfig, getBandHex, renderFormattedText } from '../../utils/renderUtils';
import { Prompt } from '../../types';
import { describeAccess, planLabelForFeature, requestUpgrade } from '../../services/entitlements';
import { PlusLockChip, soonChip } from '../UpgradeModal';
import { isPlusOnSale } from '../../utils/plusSale';
import LoadingIndicator from '../LoadingIndicator';
import AiBusyOverlay from '../AiBusyOverlay';

import { FEEDBACK_CARD, NEXT_GROUND, PRIMARY_ACTION, SECONDARY_ACTION } from './feedbackChrome';
import { nextVars, ruleVars, youVars } from '../../utils/reportLevels';
import { SectionHeading } from './FeedbackPieces';
import BandSpinner from '../BandSpinner';

interface ImprovedResponseSectionProps {
  /** The rewrite as this client may present it; empty when there is none to show. */
  revisedText: string;
  /** The edits the marker says it made. Shown beneath the rewrite when there are any. */
  keyChanges: string[];
  prompt: Prompt;
  /** The student's own mark, which the rewrite is measured against. */
  overallMark: number;
  exemplarMark: number;
  exemplarBand: number;
  exemplarConfig: BandConfig;
  /** The plan withholds the rewrite: the section is drawn as its locked state. */
  upgradesLocked: boolean;
  isImproving: boolean;
  /** Open the side-by-side diff. Absent until an improvement has been made. */
  onCompareImprovement?: () => void;
  onImproveAnswer: () => void;
  className?: string;
}

/** The inner radius of the card: its 20px outer radius less the 1px border. A veil
 *  sits inside the border, so it takes this, not the outer radius (see AiBusyOverlay). */

/**
 * The rewrite of the student's answer, one mark higher, as a card directly under
 * the next step. It is the text with its controls, the locked state a free plan
 * sees in its place, an offer to write it when the marking came back without one,
 * or — at full marks — the marker's version to compare against.
 *
 * The regeneration veil is laid INSIDE this card and nowhere else. Over the whole
 * report it sat about 780px above the viewport on a phone, so the student saw a
 * blank veil over a page they could not see the loader on.
 */
const ImprovedResponseSection: React.FC<ImprovedResponseSectionProps> = ({
  revisedText,
  keyChanges,
  prompt,
  overallMark,
  exemplarMark,
  exemplarBand,
  exemplarConfig,
  upgradesLocked,
  isImproving,
  onCompareImprovement,
  onImproveAnswer,
  className = '',
}) => {
  const markGap = Math.max(0, exemplarMark - overallMark);
  const gapWords = markGap === 1 ? 'one mark higher' : `${markGap} marks higher`;
  const atCeiling = overallMark >= prompt.totalMarks;

  // The veil's loader is centred on this card. When the card is taller than the screen
  // and Regenerate was pressed at its foot, the loader can sit above the modal's header,
  // so the card is brought into view. Only then: a card already in view does not move.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isImproving || !cardRef.current) return;
    const r = cardRef.current.getBoundingClientRect();
    const mid = (r.top + r.bottom) / 2;
    const clear = mid > 120 && mid < window.innerHeight - 120;
    if (clear) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    cardRef.current.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [isImproving]);

  if (!revisedText && atCeiling) return null;

  return (
    // The whole section is the improvement, so the band its light-theme card edges and
    // wash read (`--band-rgb`, set to the You band on the window) is the Improved band here.
    <section
      id="report-improved"
      className={`scroll-mt-20 ${className ?? ''}`}
      style={{ ...youVars(exemplarBand), ...nextVars(exemplarBand) } as React.CSSProperties}
    >
      <SectionHeading
        icon={Zap}
        label={atCeiling ? "Marker's version" : 'Improved response'}
        tone={exemplarConfig.text}
        toneBg={exemplarConfig.bg}
      >
        {revisedText && !atCeiling && (
          // The level, stated as the key states it (3/8 · Band 2), in the Improved band; the
          // quiet words say how far that is from the student's own mark.
          <span className="ml-auto flex flex-wrap items-center gap-2 min-w-0">
            <span
              className={`${NEXT_GROUND} t-label inline-flex items-center rounded-lg px-2 py-0.5 tabular-nums whitespace-nowrap`}
            >
              {exemplarMark}/{prompt.totalMarks} · Band {exemplarBand}
            </span>
            <span className="t-label text-slate-600 dark:text-slate-400 whitespace-nowrap">
              {gapWords}
            </span>
          </span>
        )}
        {revisedText && atCeiling && (
          <span className="t-label ml-auto text-slate-600 dark:text-slate-400">
            Already full marks
          </span>
        )}
        {upgradesLocked && <PlusLockChip feature="answerUpgrades" />}
      </SectionHeading>

      <div
        ref={cardRef}
        className={`${FEEDBACK_CARD} card-rule-top relative overflow-hidden`}
        style={ruleVars(exemplarBand) as React.CSSProperties}
      >
        {/* The card's top rule, in the Improved band: 4px like every trim in the
            app. The card's top edge takes the same colour (`card-rule-top`), so the rule
            and the edge read as one line that follows the rounded corners. */}
        <div className="h-1 bg-[rgb(var(--next-rgb))]" aria-hidden="true" />

        {/* The veil is inside the card and takes no radius of its own: the card's
            overflow clip is its padding edge at the inner radius, so the veil is
            cut to the same corners as the card's content. It covers the card's own
            text and buttons, not the page. */}
        <AiBusyOverlay show={isImproving} rounded="rounded-none" maxWidth="max-w-3xl">
          <LoadingIndicator
            task="generation"
            wait="improve"
            message={`Lifting your answer ${gapWords}`}
            messages={['Working out the edits that earn it', 'Writing your improved answer']}
            band={exemplarBand}
            // A student's wait, like marking: the quick check gives them
            // something to answer while their answer is lifted.
            quiz
          />
        </AiBusyOverlay>

        {revisedText ? (
          <>
            <div className="px-6 sm:px-8 pt-6">
              <p className="t-label mb-3 text-slate-600 dark:text-slate-400">
                {atCeiling
                  ? 'You already have full marks. This is the marker’s version, to compare with yours.'
                  : "Your answer with the marker's edits made"}
              </p>
            </div>

            {/* The rewrite on a ruled sheet, the way the writing area holds the
                student's own words: the same rules and margin, at the card's gutter.
                It fills the report's card, like the commentary above it.
                It was once held to the reading column's 40rem measure, but the
                product owner ruled that a card with text stopping short reads as
                unfinished. See DesignSpec §4, "Measure". */}
            <div
              className="editor-ruling ruled-sheet relative isolate overflow-hidden bg-[rgb(var(--color-bg-surface-inset))] px-6 sm:px-8 pt-8 pb-8 font-serif text-[17px] leading-[1.8] text-slate-800 dark:text-slate-200"
              style={
                {
                  '--editor-fs': '17px',
                  '--editor-margin': getBandHex(1),
                } as React.CSSProperties
              }
            >
              {renderFormattedText(revisedText, prompt.keywords, prompt.verb)}
            </div>

            {keyChanges.length > 0 && (
              <div className="px-6 sm:px-8 pt-5 pb-6">
                <p className="t-label mb-2 text-slate-600 dark:text-slate-400">What changed</p>
                <ul className="space-y-2">
                  {keyChanges.map((change, i) => (
                    <li
                      key={i}
                      className="flex gap-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
                    >
                      <ArrowRight
                        className="w-4 h-4 mt-0.5 shrink-0 text-slate-600 dark:text-slate-400"
                        aria-hidden="true"
                      />
                      <span>{renderFormattedText(change, prompt.keywords, prompt.verb)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* The comparison is the point: the rewrite is an EDIT of the student's
                own answer, and reading it as a block of prose hides the handful of
                words that earned the mark. "Use this version" is in the footer. */}
            {(onCompareImprovement || !atCeiling) && (
              <div className="px-6 sm:px-8 py-4 border-t border-slate-300 dark:border-white/15 bg-surface-elevated flex flex-wrap items-center gap-2.5 no-print">
                {onCompareImprovement && (
                  <button onClick={onCompareImprovement} className={SECONDARY_ACTION}>
                    <Columns2 className="w-4 h-4" />
                    See the edits
                  </button>
                )}
                {/* Gated on MARKS, not bands: a student sitting at 5/6 inside the top
                    band still has a mark to win. Full marks has nothing to regenerate. */}
                {!atCeiling && (
                  <button
                    onClick={onImproveAnswer}
                    disabled={isImproving}
                    className={`${SECONDARY_ACTION} sm:ml-auto`}
                  >
                    {isImproving ? (
                      <BandSpinner size="sm" />
                    ) : (
                      <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    )}
                    {isImproving ? 'Regenerating…' : 'Regenerate'}
                  </button>
                )}
              </div>
            )}
          </>
        ) : !upgradesLocked ? (
          // The marking came back without it: the marker ran out of time on it, or left it out.
          <div className="flex flex-col items-center text-center gap-3 px-6 py-10 no-print">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              Your improved answer is not written yet
            </p>
            <p className="max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Your marking is complete. The improved answer lifts your own words {gapWords}.
            </p>
            <button
              onClick={onImproveAnswer}
              disabled={isImproving}
              className={`${PRIMARY_ACTION} ${NEXT_GROUND} mt-1`}
            >
              Write my improved answer
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center gap-3 px-6 py-10 no-print">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              Your answer, rewritten {gapWords} — in your own words
            </p>
            <p className="max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {planLabelForFeature('answerUpgrades')} rewrites what you wrote, keeping your
              structure and voice, and marks every edit so you can see exactly what the extra mark
              was for.
            </p>
            {/* Plus is not on sale, so there is nothing to buy: the same grey tag the locked
                panels use, not a filled button that reads as a purchase. */}
            {isPlusOnSale() ? (
              <button
                onClick={() => requestUpgrade('answerUpgrades')}
                className={`${PRIMARY_ACTION} ${NEXT_GROUND} mt-1`}
              >
                {describeAccess('answerUpgrades').ctaLabel}
              </button>
            ) : (
              <span className={soonChip('mt-1 px-3 py-1.5 text-xs')}>
                {describeAccess('answerUpgrades').ctaLabel}
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

export default ImprovedResponseSection;
