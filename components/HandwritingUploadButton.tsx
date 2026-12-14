import React, { Suspense, lazy } from 'react';
import { Camera } from 'lucide-react';
import { PlusLockChip } from './UpgradeModal';

/*
 * The toolbar entry point for the handwritten-answer upload, and the host that
 * mounts its dialog. The dialog is the one piece here that is lazy-loaded: it
 * pulls in the transcription service, which a student on the default path
 * never needs, so it stays out of the first-load chunk until the button (or a
 * file dropped on the writing area) is used.
 */

const HandwritingUploadModal = lazy(() => import('./HandwritingUploadModal'));

interface HandwritingUploadButtonProps {
  onOpen: () => void;
  /** The editor is disabled (an evaluation is running): kept in place, so the header does not shift. */
  disabled?: boolean;
}

/**
 * Icon button for the writing card's toolbar, in the same shape as its
 * neighbours. Shown only to a plan that includes the feature: icon-only, with
 * no label at any width, because the tray is full (a label from 1600px, or a
 * lock chip beside it, wrapped the header onto a second row, which
 * tests/e2e/workspace-chrome.spec.ts refuses). A free student is offered the
 * feature by `HandwritingWellPrompt` instead.
 */
export const HandwritingUploadButton: React.FC<HandwritingUploadButtonProps> = ({
  onOpen,
  disabled,
}) => (
  <button
    type="button"
    onClick={onOpen}
    disabled={disabled}
    title="Upload a photo or PDF of a handwritten answer"
    aria-label="Upload a photo or PDF of a handwritten answer"
    className="t-label px-1.5 h-6 sm:h-8 sm:min-w-8 max-sm:size-11 justify-center rounded-lg flex items-center text-white/60 hover:text-white hover:bg-white/10 transition-all duration-200 active:scale-[0.98] disabled:opacity-30 disabled:cursor-not-allowed"
  >
    <Camera className="w-4 h-4" aria-hidden="true" />
  </button>
);

interface HandwritingWellPromptProps {
  /** The plan does not include the feature: the Plus chip shows, and onOpen routes to the upgrade prompt. */
  locked: boolean;
  onOpen: () => void;
}

/**
 * The offer for a student who has not written anything yet: "Wrote it by hand?".
 * It sits in the writing card's footer, beside the word count and Evaluate, and
 * not over the ruled lines, so the empty page stays clear for typing. It is where
 * a free student meets the feature (with the Plus chip), and how a student on
 * Plus first finds it. It goes as soon as they type. Dropping or pasting a page
 * still works at any time.
 */
export const HandwritingWellPrompt: React.FC<HandwritingWellPromptProps> = ({ locked, onOpen }) => (
  <button
    type="button"
    onClick={onOpen}
    // Icon only: the writing footer has room for one more control, not for a
    // sentence, beside the word count, the markings chip and Evaluate. The full
    // offer is the accessible name and the tooltip.
    aria-label="Wrote it by hand? Upload a photo or PDF"
    title="Wrote it by hand? Upload a photo or PDF"
    className="inline-flex items-center gap-1.5 shrink-0 h-11 sm:h-9 min-w-11 sm:min-w-9 justify-center px-2.5 rounded-full border border-dashed border-[rgb(var(--color-border-secondary))] text-[rgb(var(--color-text-secondary))] hover:text-[rgb(var(--color-text-primary))] hover:border-[rgb(var(--color-accent))] transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
  >
    <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />
    {/* The lock alone below 1600px: spelt out, "Coming soon" took the room the
        readiness meter needs in the 1280px two-column layout. */}
    {locked && <PlusLockChip feature="handwritingUpload" compactBelowWide className="shrink-0" />}
  </button>
);

interface HandwritingUploadDialogProps {
  files: File[];
  value: string;
  codeMode?: boolean;
  questionText?: string;
  onApply: (next: string) => void;
  onClose: () => void;
}

/** The lazy dialog. Mount it only while it is open; the parent remounts it per open. */
export const HandwritingUploadDialog: React.FC<HandwritingUploadDialogProps> = (props) => (
  <Suspense fallback={null}>
    <HandwritingUploadModal
      initialFiles={props.files}
      value={props.value}
      codeMode={props.codeMode}
      questionText={props.questionText}
      onApply={props.onApply}
      onClose={props.onClose}
    />
  </Suspense>
);
