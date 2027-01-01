import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Prompt, SampleAnswer } from '../types';
import { getBandForMark, getCommandTermInfo, getPromptTermInfo } from '../data/commandTerms';
import { promptBandForMark } from '../utils/guideBands';
import { X, Save, AlertCircle, Award, FileText } from 'lucide-react';
import { getBandConfig } from '../utils/renderUtils';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import {
  CREATOR_BACKDROP,
  CREATOR_SHELL,
  CREATOR_HEADER,
  CREATOR_ICON_TILE,
  CREATOR_KICKER,
  CREATOR_TITLE,
  CREATOR_CLOSE,
  CREATOR_BODY,
  CREATOR_FOOTER,
  CREATOR_SECONDARY_BUTTON,
  CREATOR_PRIMARY_BUTTON,
  CREATOR_FIELD_LABEL,
  CREATOR_INPUT,
} from '../utils/creatorChrome';

interface SampleAnswerEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  prompt: Prompt;
  sampleToEdit: SampleAnswer;
  onSave: (updatedAnswer: SampleAnswer) => void;
}

const SampleAnswerEditorModal: React.FC<SampleAnswerEditorModalProps> = ({
  isOpen,
  onClose,
  prompt,
  sampleToEdit,
  onSave,
}) => {
  useScrollLock(isOpen);
  // An imported answer can arrive with no mark, which the field shows as 0.
  const startingMark = Number.isFinite(sampleToEdit.mark) ? sampleToEdit.mark : 0;
  const [answerText, setAnswerText] = useState('');
  const [mark, setMark] = useState(0);
  const [band, setBand] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const commandTermInfo = useMemo(
    () => getPromptTermInfo(prompt),
    [prompt.verb, prompt.bandCeiling, prompt.totalMarks]
  );

  // The verb's cognitive tier caps the achievable band (same rule the
  // generator and the audit studio's recalibration enforce): full marks on a
  // Tier-2 'Describe' question is still not a Band 6 response.
  const tierMaxBand = useMemo(
    () => getBandForMark(prompt.totalMarks, prompt.totalMarks, commandTermInfo.tier),
    [prompt.totalMarks, commandTermInfo.tier]
  );

  useEffect(() => {
    if (isOpen && sampleToEdit) {
      setAnswerText(sampleToEdit.answer ?? '');
      setMark(startingMark);
      setBand(sampleToEdit.band);
      setError(null);
    }
  }, [isOpen, sampleToEdit]);

  const isDirty =
    isOpen &&
    (answerText !== (sampleToEdit.answer ?? '') ||
      mark !== startingMark ||
      band !== sampleToEdit.band);
  useUnsavedChanges(isDirty, 'This sample answer has changes that are not saved.');

  // Escape and a press outside are easy to do by accident, so they never throw an edit
  // away. Cancel and the close button are deliberate, so they do.
  const handleStrayClose = () => {
    if (isDirty) {
      setError('You have unsaved changes. Save them, or choose Cancel to discard them.');
      return;
    }
    onClose();
  };
  useEscapeKey(isOpen, handleStrayClose);

  const handleMarkChange = (val: number) => {
    setMark(val);
    // Auto-calculate suggested band based on mark, but user can override
    const suggestedBand = promptBandForMark(prompt, val);
    setBand(suggestedBand);
  };

  const handleSave = () => {
    if (!answerText.trim()) {
      setError('Write the answer before you save it.');
      return;
    }
    if (!Number.isFinite(mark) || mark < 0 || mark > prompt.totalMarks) {
      setError(`Mark must be between 0 and ${prompt.totalMarks}.`);
      return;
    }
    setError(null);
    const updatedAnswer: SampleAnswer = {
      ...sampleToEdit,
      answer: answerText,
      mark: mark,
      band: band,
    };
    onSave(updatedAnswer);
    onClose();
  };
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);

  if (!isOpen || !sampleToEdit) return null;

  return createPortal(
    <div className={CREATOR_BACKDROP} onClick={handleStrayClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sample-editor-title"
        className={`${CREATOR_SHELL} max-w-3xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={CREATOR_HEADER}>
          <div aria-hidden="true" className={CREATOR_ICON_TILE}>
            <FileText className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            {/* The question the answer belongs to, so the title can name the answer. */}
            <p className={`${CREATOR_KICKER} truncate`}>{prompt.question}</p>
            <h2 id="sample-editor-title" className={CREATOR_TITLE}>
              Edit sample answer
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={CREATOR_CLOSE}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        {/* Content */}
        <div className={`${CREATOR_BODY} space-y-6 sm:space-y-8`}>
          <div>
            <label htmlFor="answer-text" className={CREATOR_FIELD_LABEL}>
              Answer text
            </label>
            <textarea
              id="answer-text"
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              rows={10}
              className={`${CREATOR_INPUT} font-serif leading-relaxed`}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
            <div>
              <label htmlFor="mark-input" className={CREATOR_FIELD_LABEL}>
                Mark (out of {prompt.totalMarks})
              </label>
              <div className="flex items-center gap-4">
                <input
                  id="mark-input"
                  type="number"
                  value={mark}
                  onChange={(e) => handleMarkChange(parseInt(e.target.value, 10) || 0)}
                  min="0"
                  max={prompt.totalMarks}
                  className="w-24 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[rgb(var(--color-bg-surface-inset))] py-3 px-4 text-center text-lg font-black text-[rgb(var(--color-text-primary))] focus:outline-none focus:ring-2 focus:ring-[rgb(var(--color-accent))] focus:border-[rgb(var(--color-accent))] transition"
                />
                <div className="h-1.5 flex-1 bg-white/5 light:bg-slate-200 rounded-full overflow-hidden border border-white/5 light:border-slate-300">
                  <div
                    className="h-full bg-indigo-500 light:bg-indigo-500 transition-all duration-500"
                    style={{ width: `${(mark / prompt.totalMarks) * 100}%` }}
                  />
                </div>
              </div>
            </div>

            <div>
              <span className={`block ${CREATOR_FIELD_LABEL}`}>Performance band</span>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5, 6].map((b) => {
                  const isSelected = band === b;
                  const isCappedOut = b > tierMaxBand;
                  const bConfig = getBandConfig(b);
                  return (
                    <button
                      key={b}
                      onClick={() => !isCappedOut && setBand(b)}
                      disabled={isCappedOut && !isSelected}
                      type="button"
                      aria-label={`Band ${b}`}
                      title={
                        isCappedOut
                          ? `'${prompt.verb}' caps this question at Band ${tierMaxBand}`
                          : `Band ${b}`
                      }
                      className={`
                                    w-11 h-11 sm:w-9 sm:h-10 rounded-lg text-sm font-black transition-all duration-200
                                    ${
                                      isSelected
                                        ? `${bConfig.solidBg} ${bConfig.solidText} shadow-lg scale-110 z-10 border border-white/20 light:border-white/40 ${isCappedOut ? 'ring-2 ring-amber-500/60' : ''}`
                                        : isCappedOut
                                          ? 'bg-white/[0.02] light:bg-slate-100 text-slate-500 cursor-not-allowed line-through'
                                          : 'bg-white/5 light:bg-slate-100 text-muted hover:bg-white/10 light:hover:bg-slate-200 hover:text-slate-300 light:hover:text-slate-600'
                                    }
                                `}
                    >
                      {b}
                    </button>
                  );
                })}
              </div>
              {band > tierMaxBand ? (
                <p className="t-label mt-2 text-amber-400 light:text-amber-700 flex items-center gap-1.5">
                  <AlertCircle className="w-3 h-3" /> Above the Band {tierMaxBand} cap for '
                  {prompt.verb}' — recalibration will lower it
                </p>
              ) : (
                <p className="t-label mt-2 text-muted flex items-center gap-1.5">
                  <Award className="w-3 h-3" /> Manually overridable up to Band {tierMaxBand} (
                  {`'${prompt.verb}'`} verb cap)
                </p>
              )}
            </div>
          </div>

          {(sampleToEdit.feedback || sampleToEdit.quickTip) &&
            (answerText !== sampleToEdit.answer || mark !== sampleToEdit.mark) && (
              <p className="text-xs text-muted">
                The marker's commentary was written for the saved version. Recalibrate this answer
                after you save to bring it up to date.
              </p>
            )}

          {error && (
            <div
              role="alert"
              className="p-4 rounded-xl border border-red-500/50 light:border-red-200 bg-red-500/10 light:bg-red-50 flex items-start gap-3 animate-fade-in"
            >
              <AlertCircle className="w-5 h-5 text-red-400 light:text-red-700 flex-shrink-0 mt-0.5" />
              <p className="text-xs text-red-300 light:text-red-700">{error}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={CREATOR_FOOTER}>
          <button type="button" onClick={onClose} className={CREATOR_SECONDARY_BUTTON}>
            Cancel
          </button>
          <button type="button" onClick={handleSave} className={CREATOR_PRIMARY_BUTTON}>
            <Save className="w-4 h-4" aria-hidden="true" />
            Save changes
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default SampleAnswerEditorModal;
