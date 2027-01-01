import React from 'react';
import { LogIn } from 'lucide-react';
import { NOTICE_TO_DO } from '../utils/noticeStrip';
import { SECONDARY_ACTION } from './feedback/feedbackChrome';

/**
 * Says that the sign-in has ended while the app was open. The page stays as it is, because a
 * student can be mid-sentence, and it has no dismiss button: nothing reaches the account until
 * they sign in again.
 */
const SessionEndedNotice: React.FC<{ onSignIn: () => void }> = ({ onSignIn }) => (
  <div
    role="alert"
    className="sticky top-0 z-header-pill bg-[rgb(var(--color-bg-base))] shadow-lg animate-fade-in"
  >
    <div className={NOTICE_TO_DO}>
      <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">You&apos;ve been signed out.</span> Your writing is kept on
        this device, but it isn&apos;t saving to your account. Sign in again to save it there.
      </p>
      <button type="button" onClick={onSignIn} className={`${SECONDARY_ACTION} sm:!py-1.5`}>
        Sign in again
      </button>
    </div>
  </div>
);

export default SessionEndedNotice;
