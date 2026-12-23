import React from 'react';

/**
 * The way back from the question workspace to a parent's dashboard. Shown only
 * to a parent who chose "Browse questions", above the normal header.
 *
 * Its content column is the header's (`HEADER_INNER` in `utils/headerChrome.ts`),
 * so the sentence and the button line up with the wordmark and the profile
 * control beneath them. It was `max-w-screen-2xl`, which at 1920 pulled the
 * sentence 24px in from the wordmark and the button 184px short of the profile.
 */
const ParentWorkspaceBar: React.FC<{ onBack: () => void }> = ({ onBack }) => (
  <div className="relative z-10 border-b border-edge bg-surface-elevated">
    <div className="mx-auto flex max-w-[1600px] min-[1880px]:max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
      <p className="text-sm text-secondary">
        You are browsing questions. Your children’s progress is on your dashboard.
      </p>
      <button
        type="button"
        onClick={onBack}
        className="t-label min-h-11 sm:min-h-0 px-4 py-2 rounded-xl border border-edge bg-surface text-primary can-hover:hover:bg-surface-inset touch-manipulation select-none transition-colors"
      >
        Back to your children
      </button>
    </div>
  </div>
);

export default ParentWorkspaceBar;
