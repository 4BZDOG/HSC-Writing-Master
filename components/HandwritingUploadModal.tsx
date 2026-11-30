import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, FileText, Loader2, Upload, X } from 'lucide-react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { requestUpgrade } from '../services/entitlements';
import { EvaluationLimitError, FeatureLockedError } from '../services/aiCore';
import { transcribeHandwriting, type HandwritingTranscription } from '../services/geminiService';
import {
  HANDWRITING_ACCEPT,
  HANDWRITING_TOO_LARGE_MESSAGE,
  handwritingMimeFor,
  joinTranscription,
  prepareHandwritingParts,
  validateHandwritingFiles,
} from '../services/handwritingService';
import { HANDWRITING_FEATURE, HANDWRITING_MAX_FILES } from '../utils/handwritingLimits';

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

  useEscapeKey(true, onClose);
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  useScrollLock(true);

  useEffect(
    () => () => {
      requestToken.current += 1;
    },
    []
  );

  // Object URLs for the thumbnails. Created in the effect (not in render) so a
  // StrictMode double-run makes fresh ones rather than reusing revoked ones.
  useEffect(() => {
    const urls = files.map((file) => (isPdf(file) ? '' : URL.createObjectURL(file)));
    setPreviews(urls);
    return () => urls.forEach((url) => url && URL.revokeObjectURL(url));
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
      setTranscription(result);
      setDraft(result.text);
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

  const hasResponse = value.trim().length > 0;
  const hasText = draft.trim().length > 0;
  const illegible = transcription?.illegibleCount ?? 0;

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
        className="bg-[rgb(var(--color-bg-surface))] rounded-2xl shadow-lg w-full max-w-lg max-h-[90vh] flex flex-col border border-[rgb(var(--color-border-secondary))] clip-stable animate-fade-in-up overflow-hidden"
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
                    : 'border-[rgb(var(--color-border-secondary))] bg-[rgb(var(--color-bg-surface-inset))]'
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
                  className="mt-3 py-2 px-4 rounded-lg text-sm font-semibold bg-[rgb(var(--color-bg-surface-light))] text-[rgb(var(--color-text-primary))] border border-[rgb(var(--color-border-secondary))] hover:bg-white/10 disabled:opacity-40 transition"
                >
                  Choose files
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept={HANDWRITING_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    addFiles(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
              </div>

              <p className="text-xs text-[rgb(var(--color-text-muted))]">
                Photograph each page flat, in good light, filling the frame. Up to{' '}
                {HANDWRITING_MAX_FILES} pages, in the order you list them.
              </p>

              {files.length > 0 && (
                <ol className="space-y-2" aria-label="Pages to transcribe">
                  {files.map((file, index) => (
                    <li
                      key={`${file.name}-${index}`}
                      className="flex items-center gap-3 rounded-lg bg-[rgb(var(--color-bg-surface-inset))] border border-[rgb(var(--color-border-secondary))] p-2"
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

              {(errors.length > 0 || formError) && (
                <div role="alert" className="space-y-1">
                  {formError && <p className="text-sm text-red-500">{formError}</p>}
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
            <div className="flex flex-col items-center text-center py-10" role="status">
              <Loader2 className="w-8 h-8 animate-spin text-[rgb(var(--color-accent))] mb-3" />
              <p className="text-sm font-semibold text-[rgb(var(--color-text-primary))]">
                Reading your handwriting…
              </p>
              <p className="text-xs text-[rgb(var(--color-text-muted))] mt-1">
                This can take a little while for several pages.
              </p>
            </div>
          )}

          {step === 'review' && transcription && (
            <div className="space-y-3">
              {illegible > 0 && (
                <p className="text-sm text-amber-600 dark:text-amber-400">
                  {illegible === 1
                    ? 'One word could not be read. It is marked [illegible]: replace it with what you wrote.'
                    : `${illegible} words could not be read. They are marked [illegible]: replace each one with what you wrote.`}
                </p>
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
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  aria-label="Transcribed text"
                  rows={12}
                  spellCheck={false}
                  className={`w-full rounded-xl bg-[rgb(var(--color-bg-surface-inset))] border border-[rgb(var(--color-border-secondary))] p-4 text-[rgb(var(--color-text-primary))] font-serif leading-relaxed focus:outline-none focus:ring-2 focus:ring-[rgb(var(--color-accent))]/40 resize-y ${codeMode ? 'font-mono whitespace-pre' : 'whitespace-pre-wrap'}`}
                />
              ) : (
                <p className="text-sm text-[rgb(var(--color-text-secondary))] py-6 text-center">
                  No handwriting was found on these pages.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-[rgb(var(--color-bg-surface-inset))]/50 border-t border-[rgb(var(--color-border-secondary))] flex flex-wrap justify-end gap-2">
          {step === 'choose' && (
            <>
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
                disabled={files.length === 0}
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
                className="py-2.5 px-4 rounded-lg text-sm font-semibold text-[rgb(var(--color-text-muted))] hover:text-[rgb(var(--color-text-primary))] transition"
              >
                Back
              </button>
              {hasText &&
                (hasResponse ? (
                  <>
                    <button
                      type="button"
                      onClick={() => apply('append')}
                      className="py-2.5 px-4 rounded-lg text-sm font-semibold bg-[rgb(var(--color-bg-surface-light))] text-[rgb(var(--color-text-primary))] border border-[rgb(var(--color-border-secondary))] hover:bg-white/10 transition"
                    >
                      Add to the end
                    </button>
                    <button
                      type="button"
                      onClick={() => apply('replace')}
                      className="py-2.5 px-5 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white transition"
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
