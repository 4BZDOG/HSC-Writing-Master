import React, { lazy, Suspense, useState } from 'react';
import { PenLine } from 'lucide-react';
import type { GuestDraft } from '../utils/guestDraft';
import { NOTICE_TO_DO } from '../utils/noticeStrip';
import { wordCountLabel } from '../utils/wordCount';
import { SECONDARY_ACTION } from './feedback/feedbackChrome';

const GuestDraftModal = lazy(() => import('./GuestDraftModal'));

interface GuestDraftNoticeProps {
  draft: GuestDraft;
  /** The account's response already has words, so these would go below them. */
  hasResponse: boolean;
  onUse: () => void;
  onLeaveOut: () => void;
}

/**
 * Offers the words a guest wrote to the account that has just signed in. It asks rather than
 * adds, because on a shared computer they may be somebody else's.
 */
const GuestDraftNotice: React.FC<GuestDraftNoticeProps> = ({
  draft,
  hasResponse,
  onUse,
  onLeaveOut,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <section aria-label="Your guest response" className={NOTICE_TO_DO}>
        <PenLine className="w-4 h-4 shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1">
          <span className="font-semibold">
            {wordCountLabel(draft.text)} written as a guest before you signed in.
          </span>{' '}
          <span className="max-sm:hidden">Not in your account yet.</span>
        </p>
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-haspopup="dialog"
          className={`${SECONDARY_ACTION} sm:!py-1.5`}
        >
          See the words
        </button>
      </section>
      {isOpen && (
        <Suspense fallback={null}>
          <GuestDraftModal
            draft={draft}
            hasResponse={hasResponse}
            onUse={onUse}
            onLeaveOut={onLeaveOut}
            onClose={() => setIsOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
};

export default GuestDraftNotice;
