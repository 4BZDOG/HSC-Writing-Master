import React, { useState, useMemo, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { Prompt, SampleAnswer } from '../types';
import { reviseSampleAnswer, type SyllabusKeywordContext } from '../services/geminiService';
import {
  getBandForMark,
  getCommandTermInfo,
  getTargetBand,
  TIER_GROUPS,
  getPromptTermInfo,
} from '../data/commandTerms';
import LoadingIndicator from './LoadingIndicator';
import AiBusyOverlay from './AiBusyOverlay';
import { X, RefreshCw, Info } from 'lucide-react';
import { getBandConfig, getBandRgb } from '../utils/renderUtils';
import { nextLevelOnGuide, promptBandForMark } from '../utils/guideBands';
import AiErrorNotice from './AiErrorNotice';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import { marksLabel } from '../utils/marksLabel';

interface SampleAnswerRevisionModalProps {
  isOpen: boolean;
  onClose: () => void;
  prompt: Prompt;
  /** The syllabus above this question, so the revision is rewritten on the
   *  same must-use terms a freshly generated exemplar would be. */
  syllabus?: SyllabusKeywordContext;
  sampleToRevise: SampleAnswer;
  existingMarks: number[];
  onRevisionComplete: (revisedAnswer: SampleAnswer) => void;
}

const SampleAnswerRevisionModal: React.FC<SampleAnswerRevisionModalProps> = ({
  isOpen,
  onClose,
  prompt,
  syllabus,
  sampleToRevise,
  existingMarks,
  onRevisionComplete,
}) => {
  const commandTermInfo = useMemo(
    () => getPromptTermInfo(prompt),
    [prompt.verb, prompt.bandCeiling, prompt.totalMarks]
  );

  // The marks already on this question, as a string. The accordion hands in a
  // fresh array on every render, so the array's identity says nothing about
  // whether the marks changed. Keying on the content means a parent's re-render
  // cannot reset a revision that is part way through.
  const takenKey = existingMarks
    .slice()
    .sort((a, b) => a - b)
    .join(',');
  const availableMarks = useMemo(() => {
    const taken = new Set(takenKey ? takenKey.split(',').map(Number) : []);
    return Array.from({ length: prompt.totalMarks + 1 }, (_, i) => i).filter(
      (m) => m !== sampleToRevise.mark && !taken.has(m)
    );
  }, [prompt.totalMarks, sampleToRevise.mark, takenKey]);

  // The mark a revision starts on. It is the next band up, from the same edge a
  // student's own answer is lifted to (`getNextLevelTarget`), so one press of
  // "Revise with AI" makes the sample better rather than worse. The old default
  // was the lowest unused mark, which on a 6/6 sample is 0/6: a zero-mark rewrite
  // one click away. At the top of the ladder there is no band above, so it steps
  // down to the nearest unused mark below, which is 5/6 for a 6/6 sample.
  const defaultMark = useMemo(() => {
    const { targetMark } = nextLevelOnGuide(
      sampleToRevise.mark,
      prompt.totalMarks,
      commandTermInfo.tier,
      prompt.markingCriteria
    );
    const up = availableMarks.find((m) => m > sampleToRevise.mark && m >= targetMark);
    if (up !== undefined) return up;
    const down = [...availableMarks].reverse().find((m) => m < sampleToRevise.mark);
    return down ?? availableMarks[0] ?? 0;
  }, [availableMarks, sampleToRevise.mark, prompt.totalMarks, commandTermInfo.tier]);

  const [targetMark, setTargetMark] = useState(defaultMark);
  const [isLoading, setIsLoading] = useState(false);
  // Escape closes this modal like every other modal surface (but never mid-operation).
  useEscapeKey(isOpen && !isLoading, onClose);
  useScrollLock(isOpen);
  const [error, setError] = useState<string | null>(null);
  const originalLabelId = useId();

  // The band this sample is ALREADY at, through the Verb Gate — not the `band`
  // field stored on the record.
  //
  // Three parts of the app already treat the stored value as a cache of this
  // one rather than a fact: the v2.4.0 migration rewrites it from
  // `promptBandForMark` (`recalculateSampleAnswerBands`), `RecalibrateSamplesModal`
  // reports `sample.band !== derivedBand` as a mismatch to repair, and the
  // content audit writes the strict band over it. This modal was the last
  // reader trusting it, and the bundled seed shows what that costs: a 4/4
  // DESCRIBE stored as `band: 6` opened a fully purple Band 6 dialog from an
  // orange Band 2 row, because DESCRIBE is Tier 2 and caps there. Derived the
  // same way `SampleAnswersAccordion` derives the row's own placard, so the
  // dialog cannot disagree with the thing that opened it.
  const sourceBand = useMemo(
    () => promptBandForMark(prompt, sampleToRevise.mark),
    [sampleToRevise.mark, prompt]
  );
  const bandConfig = useMemo(() => getBandConfig(sourceBand), [sourceBand]);
  const tierInfo = useMemo(
    () => TIER_GROUPS.find((t) => t.tier === commandTermInfo.tier),
    [commandTermInfo.tier]
  );

  // Calculate the band for the *currently selected* target mark to display in the UI
  const targetBand = useMemo(() => promptBandForMark(prompt, targetMark), [targetMark, prompt]);

  // Calculate potential band (uncapped) to detect if capping is active
  const potentialBand = useMemo(
    () => getBandForMark(targetMark, prompt.totalMarks, 6),
    [targetMark, prompt.totalMarks]
  );
  const isCapped = tierInfo && targetBand < potentialBand;

  // Keyed on the default mark, not on the marks array, so it runs when the modal
  // opens or the answer under revision changes, and never on a re-render that
  // brings the same content in a new array.
  useEffect(() => {
    if (isOpen) {
      setTargetMark(defaultMark);
      setIsLoading(false);
      setError(null);
    }
  }, [isOpen, defaultMark]);

  const handleRevise = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const revisedAnswer = await reviseSampleAnswer(prompt, sampleToRevise, targetMark, syllabus);
      onRevisionComplete(revisedAnswer);
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revise sample answer.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    if (!isLoading) {
      onClose();
    }
  };
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);

  if (!isOpen) return null;

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Revise sample answer"
      className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-modal p-4"
      onClick={handleClose}
    >
      <div
        // The band colour once, inheriting to the seam below. Same split the
        // generator modal took: the SHELL keeps the statement, the internal
        // seam drops to the quiet strength — two saturated 2px lines within
        // 90px of each other is the band spent twice on structure, and the
        // second one lands on this band's own pale wash.
        style={{ '--band-rgb': getBandRgb(sourceBand) } as React.CSSProperties}
        className={`
          bg-[rgb(var(--color-bg-surface))] light:bg-white rounded-surface shadow-lg
          w-full max-w-4xl border-2 band-edge-strong
          clip-stable animate-fade-in-up overflow-hidden flex flex-col max-h-[90vh]
        `}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`
            px-6 py-5 border-b-2 band-edge
            ${bandConfig.bg}
          `}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {/* The icon's ink is the band's own `band-solid` ink. White on
                  the yellow band's gradient was under the 3:1 a graphic needs. */}
              <div className="w-10 h-10 rounded-xl band-solid flex items-center justify-center shadow-lg">
                <RefreshCw className="w-5 h-5" />
              </div>
              <div>
                <h2 className={`text-xl font-bold ${bandConfig.text}`}>Revise sample answer</h2>
                <p className="text-sm text-[rgb(var(--color-text-muted))]">
                  Rewrite this answer to achieve a different mark.
                </p>
              </div>
            </div>
            <button
              onClick={handleClose}
              disabled={isLoading}
              aria-label="Close"
              className="
                w-11 h-11 sm:w-9 sm:h-9 rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/50
                can-hover:hover:bg-white/10 light:can-hover:hover:bg-slate-200 transition-all duration-200 touch-manipulation
                flex items-center justify-center group disabled:opacity-50 disabled:cursor-not-allowed
              "
            >
              <X className="w-4 h-4 text-[rgb(var(--color-text-muted))] group-hover:text-[rgb(var(--color-text-primary))] transition-colors" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Original Answer Section. The label names the box beside it, so a
                screen reader announces the answer under its own heading, and the
                box takes focus so its text can be scrolled from the keyboard. */}
            <div className="flex flex-col">
              <p
                id={originalLabelId}
                className={`block text-sm font-semibold mb-3 ${bandConfig.text}`}
              >
                Original answer ({sampleToRevise.mark}/{marksLabel(prompt.totalMarks)})
              </p>
              <div
                role="region"
                aria-labelledby={originalLabelId}
                tabIndex={0}
                className="
                flex-1 bg-[rgb(var(--color-bg-surface-inset))]/50 p-4 rounded-lg border border-[rgb(var(--color-border-secondary))]
                overflow-y-auto text-sm text-[rgb(var(--color-text-secondary))] font-serif
                transition-all duration-200 min-h-[12rem]
              "
              >
                {sampleToRevise.answer}
              </div>
            </div>

            {/* Target Mark Section */}
            <div className="flex flex-col">
              <label
                htmlFor="mark-select"
                className="block text-sm font-semibold text-[rgb(var(--color-text-primary))] mb-3"
              >
                New target mark
              </label>
              <select
                id="mark-select"
                value={targetMark}
                onChange={(e) => setTargetMark(Number(e.target.value))}
                className="
                  w-full bg-[rgb(var(--color-bg-surface-light))] border border-[rgb(var(--color-border-secondary))]
                  rounded-lg py-3 px-4 min-h-11 text-base sm:text-sm text-[rgb(var(--color-text-primary))]
                  focus:outline-none focus:ring-2 focus:ring-[rgb(var(--color-accent))]/50
                  transition-all duration-200 mb-3
                "
              >
                {availableMarks.length > 0 ? (
                  availableMarks.map((mark) => {
                    const b = promptBandForMark(prompt, mark);
                    return (
                      <option key={mark} value={mark}>
                        {mark} / {prompt.totalMarks} (Band {b})
                      </option>
                    );
                  })
                ) : (
                  <option disabled>No other marks available</option>
                )}
              </select>

              {isCapped && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-500/10 light:bg-amber-50 border border-amber-500/20 light:border-amber-200 text-amber-200 light:text-amber-700 text-xs mb-3 animate-fade-in">
                  <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <p>
                    <strong>Verb Constraint:</strong> '{prompt.verb}' caps the maximum standard at{' '}
                    <strong>Band {getTargetBand(prompt.totalMarks, commandTermInfo.tier)}</strong>.
                    Even with {targetMark}/{marksLabel(prompt.totalMarks)}, the revised answer will
                    be written to Band {getTargetBand(prompt.totalMarks, commandTermInfo.tier)}{' '}
                    depth, not higher.
                  </p>
                </div>
              )}

              <p className="text-xs text-[rgb(var(--color-text-muted))] leading-relaxed">
                The AI will adjust the quality and detail of the original answer to fit the new
                target mark. Content depth, keyword usage, and example quality will be automatically
                scaled.
              </p>
            </div>
          </div>

          {/* Error State */}
          {error && (
            <AiErrorNotice
              title="Revision failed"
              message={error}
              onDismiss={() => setError(null)}
            />
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-5 border-t border-[rgb(var(--color-border-secondary))] light:border-slate-200 bg-[rgb(var(--color-bg-surface-inset))]/30 light:bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2 text-xs text-[rgb(var(--color-text-muted))]">
            <Info className="w-3.5 h-3.5" />
            <span>Revision typically takes 8-20 seconds</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={handleClose}
              disabled={isLoading}
              className="
                min-h-11 sm:min-h-0 py-2.5 px-5 rounded-lg font-medium text-[rgb(var(--color-text-muted))]
                bg-[rgb(var(--color-bg-surface-inset))]/50 can-hover:hover:bg-white/10 light:can-hover:hover:bg-slate-200
                transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed touch-manipulation
              "
            >
              Cancel
            </button>
            <button
              onClick={handleRevise}
              disabled={availableMarks.length === 0 || isLoading}
              className={`
                min-h-11 sm:min-h-0 py-2.5 px-5 rounded-lg font-semibold band-solid
                can-hover:hover:shadow-lg ${bandConfig.glow}
                active:scale-[0.98]
                transition-all duration-200 touch-manipulation
                disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:transform-none
                flex items-center gap-2
              `}
            >
              {isLoading && <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>Revise with AI</span>
            </button>
          </div>
        </div>

        <AiBusyOverlay show={isLoading}>
          <LoadingIndicator
            task="generation"
            message={`Recalibrating to Band ${targetBand}`}
            messages={[
              'Analysing original response…',
              'Adjusting quality and depth…',
              'Aligning to new mark criteria…',
            ]}
            duration={10}
            band={targetBand}
          />
        </AiBusyOverlay>
      </div>
    </div>,
    document.body
  );
};

export default SampleAnswerRevisionModal;
