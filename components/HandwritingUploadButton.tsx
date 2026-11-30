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
  /** The plan does not include the feature: the chip shows, and onOpen routes to the upgrade prompt. */
  locked: boolean;
  onOpen: () => void;
  /** The editor is disabled (an evaluation is running): kept in place, so the header does not shift. */
  disabled?: boolean;
}

/** Icon button for the writing card's toolbar, in the same shape as its neighbours. */
export const HandwritingUploadButton: React.FC<HandwritingUploadButtonProps> = ({
  locked,
  onOpen,
  disabled,
}) => (
  <button
    type="button"
    onClick={onOpen}
    disabled={disabled}
    title="Upload a photo or PDF of a handwritten answer"
    aria-label="Handwriting: upload a photo or PDF of a handwritten answer"
    className="relative t-label px-1.5 h-6 sm:h-8 sm:min-w-8 max-sm:size-11 max-sm:justify-center rounded-lg flex items-center gap-1.5 text-white/60 hover:text-white hover:bg-white/10 transition-all duration-200 active:scale-[0.98] disabled:opacity-30 disabled:cursor-not-allowed"
  >
    <Camera className="w-4 h-4" />
    {/* Label from the same width as Coach and Exam, so the header stays one line. */}
    <span className="hidden min-[1600px]:inline">Handwriting</span>
    {locked && (
      <PlusLockChip
        feature="handwritingUpload"
        compactOnPhone
        className="ml-0.5 max-sm:absolute max-sm:top-0 max-sm:right-0 max-sm:px-0"
      />
    )}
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
