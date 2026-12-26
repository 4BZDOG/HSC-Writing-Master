import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { CreditCard, FlaskConical, Lock, X } from 'lucide-react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { useCourseUnlockPrice } from '../hooks/useLivePrices';
import type { ToastType } from '../hooks/useToast';
import type { User } from '../types';
import {
  COURSE_UNLOCK_CODE,
  loadOwnedCourseUnlocks,
  startCourseUnlockCheckout,
} from '../services/courseAccess';
import { gstNoteFor } from '../services/livePrices';
import TestPaymentsNotice from './TestPaymentsNotice';
import {
  courseUnlocksDemoMode,
  getDemoState,
  recordDemoPurchase,
} from '../services/courseUnlockDemo';

/** How long an unlock lasts, as the test site's settings say. */
export const demoUnlockLengthText = (days: number | null): string =>
  days === null
    ? 'It never expires.'
    : days === 365
      ? 'It lasts a year.'
      : `It lasts ${days} day${days === 1 ? '' : 's'}.`;

/** Said in place of a price when the server has not sent one. */
export const COURSE_UNLOCK_PRICE_FALLBACK = 'a small one-off fee';

interface CourseUnlockModalProps {
  isOpen: boolean;
  onClose: () => void;
  courseId: string | null;
  courseName: string;
  user: User | null;
  showToast: (message: string, type: ToastType) => void;
  /**
   * The server says the course is already open by plan (409 course_included). The
   * dialog closes and the marking that asked for it carries on.
   */
  onIncluded?: () => void;
  /** Opens the course unlocks test panel. Offered on the test site only. */
  onOpenTestPanel?: () => void;
  /** Takes a guest to sign in or create an account, since an unlock needs one. */
  onSignIn?: () => void;
}

/**
 * The one-off unlock for a locked course. Opened when a student marks a locked
 * course, or when the server refuses one with 402 course_locked. The dialog is
 * lazy-loaded from AppModals, so it is not part of the first load.
 *
 * It follows UpgradeModal's dialog: a portal, aria-modal, a labelled title, a focus
 * trap, Escape to close, the backdrop to close, and the scroll locked behind it.
 */
const CourseUnlockModal: React.FC<CourseUnlockModalProps> = ({
  isOpen,
  onClose,
  courseId,
  courseName,
  user,
  showToast,
  onIncluded,
  onOpenTestPanel,
  onSignIn,
}) => {
  const [busy, setBusy] = useState(false);
  /** The test site's stand-in for Stripe Checkout (courseUnlockDemo.ts). */
  const [testCheckout, setTestCheckout] = useState(false);
  const demo = courseUnlocksDemoMode();
  const price = useCourseUnlockPrice();
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);
  const close = () => {
    setTestCheckout(false);
    onClose();
  };
  useEscapeKey(isOpen, close);
  useScrollLock(isOpen);

  if (!isOpen || !courseId) return null;

  const isGuest = user?.role === 'guest';
  const priceText = price?.display ?? COURSE_UNLOCK_PRICE_FALLBACK;
  const gst = price ? gstNoteFor(price.taxBehavior) : null;

  const handleUnlock = async () => {
    if (busy) return;
    setBusy(true);
    const result = await startCourseUnlockCheckout(courseId, user);
    if (result.code === COURSE_UNLOCK_CODE.testCheckout) {
      setBusy(false);
      setTestCheckout(true);
      return;
    }
    if (result.url) {
      // Leaving for Stripe: the button stays busy until the page goes.
      window.location.href = result.url;
      return;
    }
    setBusy(false);
    switch (result.code) {
      case COURSE_UNLOCK_CODE.courseIncluded:
        // Already open on the viewer's plan: nothing to buy, so carry on.
        close();
        onIncluded?.();
        return;
      case COURSE_UNLOCK_CODE.alreadyUnlocked:
        // Held already, so the picker is stale. Refresh it and say so.
        void loadOwnedCourseUnlocks();
        showToast(`You already have ${courseName} unlocked.`, 'info');
        close();
        return;
      case COURSE_UNLOCK_CODE.unlocksDisabled:
        showToast('Course unlocks are not available right now.', 'info');
        close();
        return;
      default:
        showToast(result.error ?? 'Could not start checkout. Please try again.', 'error');
    }
  };

  // What Stripe would do on a paid checkout: the webhook records the unlock, and the
  // browser comes back to #/course-unlocked, which re-reads the unlocks and says so.
  const completeTestPurchase = () => {
    if (!user?.username) return;
    recordDemoPurchase(user.username, courseId);
    close();
    window.location.hash = `#/course-unlocked?course=${encodeURIComponent(courseId)}`;
  };

  const cancelTestPurchase = () => {
    close();
    showToast('Checkout cancelled. Nothing was charged.', 'info');
  };

  const lengthText = demo ? demoUnlockLengthText(getDemoState().settings.durationDays) : null;

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-upgrade bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="course-unlock-title"
    >
      <div className="clip-stable w-full max-w-md rounded-surface bg-[rgb(var(--color-bg-surface))] frame-ring border-amber-400/40 shadow-[0_32px_96px_-16px_rgba(0,0,0,0.7)] overflow-hidden animate-fade-in-up flex flex-col max-h-[90vh]">
        <div className="relative px-6 py-6 bg-amber-400 text-slate-900 overflow-hidden shrink-0">
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="absolute top-3 right-3 w-11 h-11 flex items-center justify-center rounded-xl bg-black/10 hover:bg-black/20 text-slate-900 transition-colors z-20"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-4 relative z-10">
            <div className="w-14 h-14 shrink-0 rounded-2xl bg-white/25 border border-white/40 flex items-center justify-center shadow-lg">
              <Lock className="w-7 h-7" aria-hidden="true" />
            </div>
            <div className="min-w-0 pr-10">
              <span className="t-label text-slate-900/80 block">
                {testCheckout ? 'Test checkout' : 'One-off unlock'}
              </span>
              <h2
                id="course-unlock-title"
                className="text-xl font-black tracking-tight leading-tight"
              >
                Unlock {courseName}
              </h2>
            </div>
          </div>
        </div>

        {testCheckout ? (
          <div
            className="p-6 overflow-y-auto custom-scrollbar"
            data-testid="course-unlock-test-checkout"
          >
            <p className="flex items-start gap-2 text-sm text-[rgb(var(--color-text-secondary))] leading-relaxed">
              <FlaskConical className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" aria-hidden="true" />
              <span>
                This is the test site, so no card is asked for and nothing is charged. The unlock is
                saved in this browser only.
              </span>
            </p>
            <div className="mt-4 rounded-xl border border-edge p-4">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-[rgb(var(--color-text-primary))]">
                  Course unlock: {courseName}
                </span>
                <span className="font-bold text-[rgb(var(--color-text-primary))] whitespace-nowrap">
                  {priceText}
                </span>
              </div>
              <p className="text-xs text-[rgb(var(--color-text-muted))] mt-2">
                One-off payment{gst ? `, ${gst}` : ''}. {lengthText}
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-3 mt-6">
              <button
                type="button"
                onClick={cancelTestPurchase}
                className="t-label min-h-11 px-4 py-2 rounded-xl border border-edge text-[rgb(var(--color-text-secondary))] hover:bg-[rgb(var(--color-bg-surface-inset))] transition-colors"
              >
                Cancel checkout
              </button>
              <button
                type="button"
                onClick={completeTestPurchase}
                className="t-label min-h-11 flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 transition-colors shadow-lg"
              >
                <CreditCard className="w-4 h-4" aria-hidden="true" />
                Complete test purchase
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 overflow-y-auto custom-scrollbar">
            <p className="text-sm text-[rgb(var(--color-text-primary))] leading-relaxed">
              Marking and feedback for every question in {courseName}.
            </p>
            <p className="text-sm text-[rgb(var(--color-text-secondary))] leading-relaxed mt-2">
              You can already read every question and write and save answers without it.
            </p>
            {isGuest ? (
              <p className="text-sm text-[rgb(var(--color-text-secondary))] leading-relaxed mt-3">
                An unlock belongs to an account. Sign in, or create a free account, to buy one.
              </p>
            ) : (
              <>
                <p className="text-sm text-[rgb(var(--color-text-primary))] leading-relaxed mt-3">
                  {price
                    ? `One-off payment of ${price.display}${gst ? ` ${gst}` : ''}.`
                    : 'A small one-off fee, paid once.'}
                </p>
                <p className="text-xs text-[rgb(var(--color-text-muted))] leading-relaxed mt-3">
                  {lengthText ? `${lengthText} ` : ''}Your plan still sets your daily limits on
                  marking.
                </p>
              </>
            )}

            {!demo && !isGuest && <TestPaymentsNotice className="mb-3" />}
            <div className="flex flex-col-reverse sm:flex-row gap-3 mt-6">
              <button
                type="button"
                onClick={close}
                className="t-label min-h-11 px-4 py-2 rounded-xl border border-edge text-[rgb(var(--color-text-secondary))] hover:bg-[rgb(var(--color-bg-surface-inset))] transition-colors"
              >
                Not now
              </button>
              {isGuest && onSignIn && (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onSignIn();
                  }}
                  className="t-label min-h-11 flex-1 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 transition-colors shadow-lg"
                >
                  Sign in or create an account
                </button>
              )}
              {!isGuest && (
                <button
                  type="button"
                  onClick={handleUnlock}
                  disabled={busy}
                  className="t-label min-h-11 flex-1 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 active:scale-[0.98] transition shadow-lg disabled:opacity-60"
                >
                  {busy ? 'Opening checkout…' : `Unlock for ${priceText}`}
                </button>
              )}
            </div>
            {demo && onOpenTestPanel && (
              <button
                type="button"
                onClick={() => {
                  close();
                  onOpenTestPanel();
                }}
                className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[rgb(var(--color-text-secondary))] underline underline-offset-2 hover:text-[rgb(var(--color-text-primary))]"
              >
                <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                Test site: open the course unlocks panel
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

export default CourseUnlockModal;
