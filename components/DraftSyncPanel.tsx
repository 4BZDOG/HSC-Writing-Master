import React, { lazy, Suspense, useState } from 'react';
import { AlertTriangle, Files, WifiOff, X } from 'lucide-react';
import type { DraftSyncStatus } from '../hooks/useDraftSync';
import type { AccountCopy, AccountDraft } from '../utils/draftSync';
import { SECONDARY_ACTION } from './feedback/feedbackChrome';

const DraftVersionsModal = lazy(() => import('./DraftVersionsModal'));

export interface DraftSyncPanelProps {
  status: DraftSyncStatus;
  /** The account's version, when another device has changed this response too. */
  conflict?: AccountDraft;
  /** The response on this device, to compare with the account's version. */
  localText: string;
  copies: AccountCopy[];
  error: string | null;
  onKeepThisVersion: () => void;
  onUseOtherVersion: () => void;
  onUseCopy: (copyId: string) => void;
  onDeleteCopy: (copyId: string) => void;
  onDismissError: () => void;
}

/** One line under the definition row, on the writing card. The tone is its ground. */
const STRIP =
  'flex flex-shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t px-5 py-2 sm:px-6 text-sm leading-snug';
const NEUTRAL = `${STRIP} border-slate-300 dark:border-white/10 bg-surface-elevated text-[rgb(var(--color-text-secondary))]`;
const TO_DO = `${STRIP} border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-100`;
const FAILED = `${STRIP} border-red-300 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200`;

/**
 * Account draft sync's place on the writing card (#619): one line that says what there is to
 * know, with the versions themselves behind it in `DraftVersionsModal`.
 *
 * It is one line on purpose. The card has a fixed height, and the versions used to be listed
 * here in full, so a response with two kept copies had no writing area left: the copies filled
 * the card, and they stay until the student deletes them.
 */
const DraftSyncPanel: React.FC<DraftSyncPanelProps> = ({
  status,
  conflict,
  localText,
  copies,
  error,
  onKeepThisVersion,
  onUseOtherVersion,
  onUseCopy,
  onDeleteCopy,
  onDismissError,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const hasVersions = Boolean(conflict) || copies.length > 0;
  // Another sync can settle the versions while the dialog is open. Without this it would
  // stay marked open, and appear by itself the next time a version turned up.
  if (isOpen && !hasVersions) setIsOpen(false);
  if (!hasVersions && !error && status !== 'offline') return null;

  return (
    <>
      {status === 'offline' && (
        <p role="status" className={NEUTRAL}>
          <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            You are offline. Your words are kept on this device and will sync when you reconnect.
          </span>
        </p>
      )}

      {error && (
        <div role="alert" className={FAILED}>
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">{error}</p>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss this message"
            className="-my-1 flex min-h-11 min-w-11 items-center justify-center rounded-lg transition-colors hover:bg-red-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current sm:min-h-8 sm:min-w-8"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {conflict ? (
        <section aria-label="This response changed on another device" className={TO_DO}>
          <Files className="w-4 h-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            <span className="font-semibold">This response also changed on another device.</span>{' '}
            Both versions are kept.
          </p>
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            aria-haspopup="dialog"
            className={`${SECONDARY_ACTION} sm:!py-1.5`}
          >
            Compare versions
          </button>
        </section>
      ) : (
        copies.length > 0 && (
          <section aria-label="Kept copies of this response" className={NEUTRAL}>
            <Files className="w-4 h-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              {copies.length === 1
                ? '1 earlier version of this response is kept.'
                : `${copies.length} earlier versions of this response are kept.`}
            </p>
            <button
              type="button"
              onClick={() => setIsOpen(true)}
              aria-haspopup="dialog"
              className={`${SECONDARY_ACTION} sm:!py-1.5`}
            >
              See kept copies
            </button>
          </section>
        )
      )}

      {isOpen && hasVersions && (
        <Suspense fallback={null}>
          <DraftVersionsModal
            conflict={conflict}
            localText={localText}
            copies={copies}
            onKeepThisVersion={onKeepThisVersion}
            onUseOtherVersion={onUseOtherVersion}
            onUseCopy={onUseCopy}
            onDeleteCopy={onDeleteCopy}
            onClose={() => setIsOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
};

export default DraftSyncPanel;
