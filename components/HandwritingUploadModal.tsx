import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, FileText, Upload, X } from 'lucide-react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { requestUpgrade } from '../services/entitlements';
import { EvaluationLimitError, FeatureLockedError, QuotaExceededError } from '../services/aiCore';
import { getLastObservedQuota } from '../services/quotaNotifier';
import { getModelByProviderModel } from '../services/aiModels';
import { transcribeHandwriting, type HandwritingTranscription } from '../services/geminiService';
import {
  countPagesInFiles,
  handwritingAccept,
  HANDWRITING_TOO_LARGE_MESSAGE,
  handwritingMimeFor,
  joinTranscription,
  prepareHandwritingParts,
  reflowTranscription,
  validateHandwritingFiles,
} from '../services/handwritingService';
import LoadingIndicator from './LoadingIndicator';
import {
  HANDWRITING_FEATURE,
  HANDWRITING_MAX_FILES,
  HANDWRITING_MAX_PAGES,
  HANDWRITING_MODEL,
  handwritingUnits,
} from '../utils/handwritingLimits';

export interface HandwritingUploadModalProps {
  /** Files dropped on the writing area, shown in the choose step. */
  initialFiles?: File[];
  /** What the student has written so far. Decides which apply actions show. */
  value: string;
  codeMode?: boolean;
  /** The question, passed to the model as context for reading subject terms. */
  questionText?: string;
  /** The response the editor should hold: the caller passes it to onChange. */
  onApply: (next: string) => void;
  onClose: () => void;
}

type Step = 'choose' | 'reading' | 'review';

const isPdf = (file: File) => handwritingMimeFor(file) === 'application/pdf';

const callsWord = (count: number): string => (count === 1 ? 'call' : 'calls');

/** The marker the transcription writes for a word it could not read. */
const UNCLEAR = '[illegible]';
const countUnclear = (text: string): number => text.split(UNCLEAR).length - 1;

/** The page cap, in the server's own words: the same line the proxy sends. A function, so the limit is read at call time. */
const tooManyPagesMessage = (): string =>
  `You can send up to ${HANDWRITING_MAX_PAGES} pages at once. Split a longer answer into two uploads.`;

/** The reading wait's steps, in the order the student sees them. */
const READING_STEPS = [
  'Preparing your pages',
  'Reading your handwriting',
  'Joining lines into paragraphs',
  'Checking for words it could not read',
];

const formatSize = (bytes: number): string =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * What a student is told when the pages cannot be read. A refusal the server
 * explains (too many pages, too large) is shown as it stands; anything else
 * gets the one sentence that says to try again, rather than a network error.
 */
const messageFor = (error: unknown): string => {
  if (error instanceof Error) {
    const status = (error as Error & { status?: number }).status;
    if (status === 400 || status === 413 || error.message === HANDWRITING_TOO_LARGE_MESSAGE) {
      return error.message;
    }
    if (error instanceof EvaluationLimitError) return error.message;
    // The daily allowance ran out between the cost line and the reply. The
    // provider's rate limits are not this, so they keep their own wording.
    if (
      error instanceof QuotaExceededError &&
      !error.zeroFreeTierQuota &&
      /daily ai limit/i.test(error.message)
    ) {
      return 'You do not have enough AI calls left today to read these pages. Your allowance resets at midnight UTC.';
    }
  }
  return 'We could not read those pages. Check that the photos are clear and the whole page is in the frame, then try again.';
};

const HandwritingUploadModal: React.FC<HandwritingUploadModalProps> = ({
  initialFiles = [],
  value,
  codeMode = false,
  questionText,
  onApply,
  onClose,
}) => {
  const titleId = useId();
  const noteId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  // Bumped when a transcription is cancelled or the modal closes, so a reply
  // that arrives late is thrown away rather than shown over the wrong step.
  const requestToken = useRef(0);

  const [step, setStep] = useState<Step>('choose');
  const [files, setFiles] = useState<File[]>(() => validateHandwritingFiles(initialFiles).ok);
  const [errors, setErrors] = useState<string[]>(
    () => validateHandwritingFiles(initialFiles).errors
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [previews, setPreviews] = useState<string[]>([]);
  const [transcription, setTranscription] = useState<HandwritingTranscription | null>(null);
  const [draft, setDraft] = useState('');
  // Pages in the chosen files, counted before anything is sent (null while a PDF is read).
  const [pages, setPages] = useState<number | null>(null);
  // The page shown large beside the transcription, so the words can be checked against it.
  const [viewPage, setViewPage] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Where the last "go to next unclear word" search stopped in the text.
  const unclearCursor = useRef(0);

  useEscapeKey(true, onClose);
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  useScrollLock(true);

  useEffect(
    () => () => {
      requestToken.current += 1;
    },
    []
  );

  // A focused control that leaves the page takes focus to <body>. Transcribe
  // becomes Cancel while the page is read, and the review step replaces that, so
  // a keyboard or screen-reader user was left outside the dialog. When the step
  // changes and focus has gone, it moves to the step's first control.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.contains(document.activeElement)) return;
    const first = dialog.querySelector<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href]'
    );
    (first ?? dialog).focus({ preventScroll: true });
  }, [step]);

  // Object URLs for the thumbnails. Created in the effect (not in render) so a
  // StrictMode double-run makes fresh ones rather than reusing revoked ones.
  useEffect(() => {
    const urls = files.map((file) => (isPdf(file) ? '' : URL.createObjectURL(file)));
    setPreviews(urls);
    return () => urls.forEach((url) => url && URL.revokeObjectURL(url));
  }, [files]);

  // Counted again whenever the list changes. Until a PDF has been read, the
  // file count stands in for it: a photo is one page either way.
  useEffect(() => {
    let current = true;
    setPages(null);
    countPagesInFiles(files)
      .then((count) => current && setPages(count))
      .catch(() => current && setPages(files.length));
    return () => {
      current = false;
    };
  }, [files]);

  const addFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    const check = validateHandwritingFiles([...files, ...incoming]);
    setFiles(check.ok);
    // Only the new arrivals can be refused; the files already listed were fine.
    setErrors(check.errors);
    setFormError(null);
  };

  const removeFile = (index: number) => {
    setFiles((current) => current.filter((_, i) => i !== index));
    setErrors([]);
  };

  const startTranscription = async () => {
    const token = ++requestToken.current;
    setFormError(null);
    setStep('reading');
    try {
      const parts = await prepareHandwritingParts(files);
      const result = await transcribeHandwriting(parts, { codeMode, questionText });
      if (token !== requestToken.current) return;
      // The model is told not to copy the page's line ends; this removes any that it copied anyway.
      const text = reflowTranscription(result.text, { codeMode });
      setTranscription({ ...result, text });
      setDraft(text);
      setStep('review');
    } catch (error) {
      if (token !== requestToken.current) return;
      if (error instanceof FeatureLockedError) {
        // The plan does not include this. Send the student to the upgrade
        // prompt, rather than explaining an error they cannot fix here.
        requestUpgrade(HANDWRITING_FEATURE);
        onClose();
        return;
      }
      setFormError(messageFor(error));
      setStep('choose');
    }
  };

  const cancelReading = () => {
    requestToken.current += 1;
    setStep('choose');
  };

  const apply = (mode: 'replace' | 'append') => {
    onApply(joinTranscription(value, draft, mode));
    onClose();
  };

  // Selects the next [illegible] in the text, wrapping to the first, so the
  // student can go straight to each word they have to replace.
  const findNextUnclear = () => {
    const field = textareaRef.current;
    if (!field) return;
    let at = draft.indexOf(UNCLEAR, unclearCursor.current);
    if (at < 0) at = draft.indexOf(UNCLEAR);
    if (at < 0) return;
    unclearCursor.current = at + UNCLEAR.length;
    field.focus();
    field.setSelectionRange(at, at + UNCLEAR.length);
  };

  const hasResponse = value.trim().length > 0;
  const hasText = draft.trim().length > 0;
  const illegible = transcription?.illegibleCount ?? 0;
  // Photos only: a PDF has no picture to show beside the text.
  const photoPages = files
    .map((_, index) => ({ index, url: previews[index] ?? '' }))
    .filter((pic) => pic.url);
  const shownPage = photoPages.find((pic) => pic.index === viewPage) ?? photoPages[0];
  // Counted from the text as it stands, so the find control stops once they are all replaced.
  const unclearLeft = countUnclear(draft);

  const pageCount = pages ?? files.length;
  const units = handwritingUnits(pageCount);
  // The last usage the proxy reported this session. Unknown until the first reply, so
  // the cost is shown without a remaining count rather than a guessed one.
  const observed = getLastObservedQuota();
  const remaining = observed ? Math.max(0, observed.limit - observed.used) : null;
  const overPageCap = pageCount > HANDWRITING_MAX_PAGES;
  const overAllowance = remaining !== null && units > remaining;
  const canTranscribe = files.length > 0 && !overPageCap && !overAllowance;
  const engineLabel = getModelByProviderModel(HANDWRITING_MODEL)?.label;

  // Portalled to <body>, for the reason ConfirmationModal gives: this is opened
  // from inside the card, and a transformed ancestor would clip the backdrop.
  if (typeof document === 'undefined' || !document.body) return null;

  return createPortal(
    <div
      role="presentation"
      className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-critical p-4"
      onClick={(e) => {
        e.stopPropagation();
        if (step !== 'reading') onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={noteId}
        className="bg-[rgb(var(--color-bg-surface))] rounded-2xl shadow-lg w-full max-w-lg max-h-[90vh] flex flex-col border border-edge clip-stable animate-fade-in-up overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-6 pt-6 pb-4">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-[rgb(var(--color-accent))]/15">
            <Camera className="w-5 h-5 text-[rgb(var(--color-accent))]" />
          </div>
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-xl font-bold text-[rgb(var(--color-text-primary))] leading-tight"
            >
              Handwritten answer
            </h2>
            <p id={noteId} className="text-sm text-[rgb(var(--color-text-secondary))] mt-1">
              {step === 'review'
                ? 'Check this against your page and fix anything misread. Leave your own mistakes in: they are what gets marked.'
                : 'Your pages are turned into text, word for word, and marked like anything you type.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[rgb(var(--color-text-muted))] hover:text-[rgb(var(--color-text-primary))] hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pb-4 overflow-y-auto custom-scrollbar min-h-0">
          {step === 'choose' && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes('Files')) return;
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  addFiles(Array.from(e.dataTransfer.files));
                }}
                className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                  dragging
                    ? 'border-[rgb(var(--color-accent))] bg-[rgb(var(--color-accent))]/10'
                    : 'border-edge bg-[rgb(var(--color-bg-surface-inset))]'
                }`}
              >
                <Upload className="w-6 h-6 mx-auto mb-2 text-[rgb(var(--color-text-muted))]" />
                <p className="text-sm text-[rgb(var(--color-text-secondary))]">
                  Drop photos or a PDF here
                </p>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={files.length >= HANDWRITING_MAX_FILES}
                  className="mt-3 py-2 px-4 rounded-lg text-sm font-semibold bg-[rgb(var(--color-bg-surface-light))] text-[rgb(var(--color-text-primary))] border border-edge hover:bg-white/10 disabled:opacity-40 transition"
                >
                  Choose files
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept={handwritingAccept()}
                  className="hidden"
                  onChange={(e) => {
                    addFiles(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
              </div>

              <p className="text-xs text-[rgb(var(--color-text-muted))]">
                Photograph each page flat, in good light, filling the frame. Up to{' '}
                {HANDWRITING_MAX_FILES} files and {HANDWRITING_MAX_PAGES} pages; a PDF counts as its
                pages, in the order you list them.
              </p>
              <p className="text-xs text-[rgb(var(--color-text-muted))]">
                Printed a writing prompt? Upload the sheet as it is. Only the handwriting on its
                answer lines is read, not the question or scenario.
              </p>

              {files.length > 0 && (
                <ol className="space-y-2" aria-label="Pages to transcribe">
                  {files.map((file, index) => (
                    <li
                      key={`${file.name}-${index}`}
                      className="flex items-center gap-3 rounded-lg bg-[rgb(var(--color-bg-surface-inset))] border border-edge p-2"
                    >
                      {previews[index] ? (
                        <img
                          src={previews[index]}
                          alt=""
                          className="w-12 h-12 rounded-lg object-cover flex-shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg flex items-center justify-center flex-shrink-0 bg-[rgb(var(--color-bg-surface-light))]">
                          <FileText className="w-5 h-5 text-[rgb(var(--color-text-muted))]" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-[rgb(var(--color-text-primary))] truncate">
                          <span className="text-[rgb(var(--color-text-muted))] mr-1.5">
                            {index + 1}.
                          </span>
                          {file.name}
                        </p>
                        <p className="text-xs text-[rgb(var(--color-text-muted))]">
                          {formatSize(file.size)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFile(index)}
                        aria-label={`Remove ${file.name}`}
                        className="p-1.5 rounded-lg text-[rgb(var(--color-text-muted))] hover:text-[rgb(var(--color-text-primary))] hover:bg-white/10 transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ol>
              )}

              {(errors.length > 0 || formError || overPageCap || overAllowance) && (
                <div role="alert" className="space-y-1">
                  {formError && <p className="text-sm text-red-500">{formError}</p>}
                  {overPageCap && <p className="text-sm text-red-500">{tooManyPagesMessage()}</p>}
                  {overAllowance && (
                    <p className="text-sm text-red-500">
                      These pages need {units} AI {callsWord(units)}, and you have {remaining} left
                      today. Remove a page, or try again after midnight UTC.
                    </p>
                  )}
                  {errors.map((error) => (
                    <p key={error} className="text-sm text-red-500">
                      {error}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          {step === 'reading' && (
            // A minimum height, not a fixed one: the wait card is taller than the
            // steps alone, and a fixed box would clip it at the top and bottom.
            <div className="min-h-[16rem] py-2 flex items-center justify-center">
              <LoadingIndicator
                task="enrichment"
                message="Transcribing your answer"
                messages={READING_STEPS}
                duration={6 + 4 * pageCount}
                engine={engineLabel}
                resultsChart={false}
              />
            </div>
          )}

          {step === 'review' && transcription && (
            <div className="space-y-3">
              {shownPage && (
                <div className="space-y-2">
                  {photoPages.length > 1 && (
                    <div
                      role="group"
                      aria-label="Your pages"
                      className="flex gap-2 overflow-x-auto pb-0.5"
                    >
                      {photoPages.map((pic) => {
                        const selected = pic.index === shownPage.index;
                        return (
                          <button
                            key={pic.index}
                            type="button"
                            onClick={() => setViewPage(pic.index)}
                            aria-label={`Show page ${pic.index + 1}`}
                            aria-pressed={selected}
                            className={`shrink-0 rounded-lg overflow-hidden border-2 transition-colors ${
                              selected
                                ? 'border-[rgb(var(--color-accent))]'
                                : 'border-edge hover:border-[rgb(var(--color-text-muted))]'
                            }`}
                          >
                            <img src={pic.url} alt="" className="block h-14 w-10 object-cover" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <img
                    src={shownPage.url}
                    alt={`Page ${shownPage.index + 1}, as you wrote it`}
                    className="w-full max-h-[28vh] sm:max-h-[32vh] object-contain rounded-lg border border-edge bg-[rgb(var(--color-bg-surface-light))]"
                  />
                </div>
              )}
              {(illegible > 0 || unclearLeft > 0) && (
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  {illegible > 0 && (
                    <p className="flex-1 min-w-[12rem] text-sm text-amber-600 dark:text-amber-400">
                      {illegible === 1
                        ? 'One word could not be read. It is marked [illegible]: replace it with what you wrote.'
                        : `${illegible} words could not be read. They are marked [illegible]: replace each one with what you wrote.`}
                    </p>
                  )}
                  {unclearLeft > 0 && (
                    <button
                      type="button"
                      onClick={findNextUnclear}
                      className="shrink-0 text-sm font-semibold text-[rgb(var(--color-accent))] hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      Go to next unclear word
                    </button>
                  )}
                </div>
              )}
              {transcription.notes.length > 0 && (
                <ul className="text-xs text-[rgb(var(--color-text-muted))] list-disc pl-5 space-y-0.5">
                  {transcription.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              )}
              {hasText ? (
                <textarea
                  ref={textareaRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  aria-label="Transcribed text"
                  rows={12}
                  spellCheck={false}
                  className={`w-full rounded-xl bg-[rgb(var(--color-bg-surface-inset))] border border-edge p-4 text-[rgb(var(--color-text-primary))] font-serif leading-relaxed focus:outline-none focus:ring-2 focus:ring-[rgb(var(--color-accent))]/40 resize-y ${codeMode ? 'font-mono whitespace-pre' : 'whitespace-pre-wrap'}`}
                />
              ) : (
                <p className="text-sm text-[rgb(var(--color-text-secondary))] py-6 text-center">
                  No handwriting was found on these pages.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-[rgb(var(--color-bg-surface-inset))]/50 border-t border-edge flex flex-wrap items-center justify-end gap-2">
          {step === 'choose' && (
            <>
              {files.length > 0 && (
                <p className="basis-full sm:basis-auto sm:mr-auto text-xs text-[rgb(var(--color-text-muted))]">
                  {`Uses ${units} of your daily AI ${callsWord(units)}`}
                </p>
              )}
              <button
                type="button"
                onClick={onClose}
                className="py-2.5 px-4 rounded-lg text-sm font-semibold text-[rgb(var(--color-text-muted))] hover:text-[rgb(var(--color-text-primary))] transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={startTranscription}
                disabled={!canTranscribe}
                className="py-2.5 px-5 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                Transcribe
              </button>
            </>
          )}
          {step === 'reading' && (
            <button
              type="button"
              onClick={cancelReading}
              className="py-2.5 px-4 rounded-lg text-sm font-semibold text-[rgb(var(--color-text-muted))] hover:text-[rgb(var(--color-text-primary))] transition"
            >
              Cancel
            </button>
          )}
          {step === 'review' && (
            <>
              <button
                type="button"
                onClick={() => setStep('choose')}
                className="py-2.5 px-4 rounded-lg text-sm font-semibold text-[rgb(var(--color-text-muted))] hover:text-[rgb(var(--color-text-primary))] transition max-sm:order-last max-sm:basis-full max-sm:text-center"
              >
                Back
              </button>
              {hasText &&
                (hasResponse ? (
                  <>
                    <button
                      type="button"
                      onClick={() => apply('append')}
                      className="py-2.5 px-4 rounded-lg text-sm font-semibold bg-[rgb(var(--color-bg-surface-light))] text-[rgb(var(--color-text-primary))] border border-edge hover:bg-white/10 transition max-sm:basis-full"
                    >
                      Add to the end
                    </button>
                    <button
                      type="button"
                      onClick={() => apply('replace')}
                      className="py-2.5 px-5 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white transition max-sm:basis-full"
                    >
                      Replace my response
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => apply('replace')}
                    className="py-2.5 px-5 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white transition"
                  >
                    Use this text
                  </button>
                ))}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default HandwritingUploadModal;
