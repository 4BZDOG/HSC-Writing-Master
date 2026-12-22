import React, { useState } from 'react';
import { AlertTriangle, Copy, Trash2, X } from 'lucide-react';
import type { DraftSyncStatus } from '../hooks/useDraftSync';
import type { AccountCopy, AccountDraft } from '../utils/draftSync';

export interface DraftSyncPanelProps {
  status: DraftSyncStatus;
  /** The account's version, when another device has changed this response too. */
  conflict?: AccountDraft;
  /** Words in the response on this device, to compare with the account's version. */
  localWords: number;
  copies: AccountCopy[];
  error: string | null;
  onKeepThisVersion: () => void;
  onUseOtherVersion: () => void;
  onUseCopy: (copyId: string) => void;
  onDeleteCopy: (copyId: string) => void;
  onDismissError: () => void;
}

const countWords = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

const whenSaved = (iso: string): string =>
  new Date(iso).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });

const buttonBase =
  'py-1.5 px-3 rounded-lg text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * The student's choice when the same unsubmitted response changed on two devices, and the
 * copies kept from earlier choices (#619). Both versions always survive: whichever the student
 * does not pick is kept as a copy, not discarded.
 */
const DraftSyncPanel: React.FC<DraftSyncPanelProps> = ({
  status,
  conflict,
  localWords,
  copies,
  error,
  onKeepThisVersion,
  onUseOtherVersion,
  onUseCopy,
  onDeleteCopy,
  onDismissError,
}) => {
  const [showOther, setShowOther] = useState(false);
  if (!conflict && copies.length === 0 && !error && status !== 'offline') return null;

  return (
    <div className="mx-5 mt-4 flex flex-col gap-3">
      {status === 'offline' && (
        <p role="status" className="text-xs text-[rgb(var(--color-text-secondary))]">
          This device is offline. Your words are kept here and will sync when you reconnect.
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded-xl bg-red-500/10 light:bg-red-50 border border-red-500/25 light:border-red-200 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-red-400 light:text-red-600 flex-shrink-0 mt-0.5" />
          <p className="text-sm flex-1 text-red-100 light:text-red-900">{error}</p>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss this message"
            className="p-1 rounded-lg text-red-300/80 light:text-red-600 hover:bg-red-500/15"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {conflict && (
        <section
          aria-label="This response changed on another device"
          className="px-4 py-3 rounded-xl bg-amber-500/10 light:bg-amber-50 border border-amber-500/30 light:border-amber-200 flex flex-col gap-2.5"
        >
          <h3 className="text-sm font-bold text-amber-100 light:text-amber-900">
            This response was also changed on another device
          </h3>
          <p className="text-xs text-amber-100/90 light:text-amber-900/90">
            This device has {localWords} {localWords === 1 ? 'word' : 'words'}. The other device
            saved {countWords(conflict.text)} {countWords(conflict.text) === 1 ? 'word' : 'words'}{' '}
            at {whenSaved(conflict.updatedAt)}. Both versions are kept. The one you do not choose is
            saved as a copy below.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onKeepThisVersion}
              className={`${buttonBase} text-amber-950 bg-amber-400 hover:bg-amber-300`}
            >
              Keep this device&apos;s version
            </button>
            <button
              type="button"
              onClick={onUseOtherVersion}
              className={`${buttonBase} text-amber-100 light:text-amber-900 border border-amber-500/40 hover:bg-amber-500/15`}
            >
              Use the other device&apos;s version
            </button>
            <button
              type="button"
              onClick={() => setShowOther((shown) => !shown)}
              aria-expanded={showOther}
              className="text-xs underline underline-offset-2 text-amber-100 light:text-amber-900"
            >
              {showOther ? 'Hide the other version' : 'Read the other version'}
            </button>
          </div>
          {showOther && (
            <pre className="whitespace-pre-wrap break-words max-h-48 overflow-y-auto custom-scrollbar p-3 rounded-lg bg-[rgb(var(--color-bg-surface-inset))] text-sm font-serif text-[rgb(var(--color-text-primary))]">
              {conflict.text || 'Empty'}
            </pre>
          )}
        </section>
      )}

      {copies.length > 0 && (
        <section
          aria-label="Kept copies of this response"
          className="px-4 py-3 rounded-xl bg-[rgb(var(--color-bg-surface-elevated))] border border-[rgb(var(--color-border-primary))] flex flex-col gap-2"
        >
          <h3 className="text-sm font-bold text-[rgb(var(--color-text-primary))]">
            Kept copies ({copies.length})
          </h3>
          <p className="text-xs text-[rgb(var(--color-text-secondary))]">
            Using a copy puts it into the response. The response&apos;s current words are kept as a
            copy first.
          </p>
          <ul className="flex flex-col gap-2">
            {copies.map((copy) => (
              <li
                key={copy.id}
                className="flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-lg bg-[rgb(var(--color-bg-surface-inset))]"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-[rgb(var(--color-text-secondary))]">
                    Kept {whenSaved(copy.keptAt)} · {countWords(copy.text)}{' '}
                    {countWords(copy.text) === 1 ? 'word' : 'words'}
                  </p>
                  <p className="text-sm truncate text-[rgb(var(--color-text-primary))]">
                    {copy.text.trim() || 'Empty'}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => onUseCopy(copy.id)}
                    className={`${buttonBase} inline-flex items-center gap-1.5 text-white bg-blue-600 hover:bg-blue-500`}
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Use this copy
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCopy(copy.id)}
                    aria-label="Delete this kept copy"
                    title="Delete this kept copy"
                    className="p-1.5 rounded-lg text-[rgb(var(--color-text-secondary))] hover:text-red-500 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

export default DraftSyncPanel;
