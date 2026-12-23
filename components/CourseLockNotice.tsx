import React from 'react';
import { Lock } from 'lucide-react';

/**
 * Said above the question and the writing card when the course is locked for the viewer
 * (projectDocs/course-unlocks.md). Without it a student could write a whole answer
 * and only learn at Evaluate that marking this course needs an unlock. The answer
 * box stays open: reading, writing and saving are never locked, only marking.
 *
 * It spans both cards. Above the writing card alone, it pushed that card down and the two
 * headers no longer stood on one line.
 *
 * Eager and small, as the workspace is on the first screen. The dialog its button
 * opens is CourseUnlockModal, which stays lazy.
 */
export const CourseLockNotice: React.FC<{
  courseName: string;
  /** The one-off price as it reads, e.g. 'A$19'. Omitted when none has arrived. */
  priceText?: string | null;
  onUnlock: () => void;
}> = ({ courseName, priceText, onUnlock }) => (
  <div
    role="note"
    className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 rounded-panel border border-amber-500/50 bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:border-amber-400/40 dark:text-amber-100 px-4 sm:px-5 py-3"
    data-testid="course-lock-notice"
  >
    <p className="flex items-start sm:items-center gap-3 text-sm leading-relaxed flex-1 min-w-0">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-tile bg-amber-400 text-slate-900">
        <Lock className="w-4 h-4" aria-hidden="true" />
      </span>
      <span>
        <span className="font-bold">Marking in {courseName} needs a one-off unlock.</span> You can
        still read the questions and write and save your answer.
      </span>
    </p>
    <button
      type="button"
      onClick={onUnlock}
      className="t-label min-h-11 sm:min-h-9 shrink-0 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
    >
      {priceText ? `Unlock for ${priceText}` : 'Unlock'}
    </button>
  </div>
);

export default CourseLockNotice;
