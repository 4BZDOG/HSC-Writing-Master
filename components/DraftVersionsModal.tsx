import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Files, Trash2, X } from 'lucide-react';
import { useBackdropDismiss } from '../hooks/useBackdropDismiss';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import type { AccountCopy, AccountDraft } from '../utils/draftSync';
import {
  CREATOR_BACKDROP,
  CREATOR_BODY,
  CREATOR_CLOSE,
  CREATOR_HEADER,
  CREATOR_ICON_TILE,
  CREATOR_SECONDARY_BUTTON,
  CREATOR_SHELL,
  CREATOR_TITLE,
} from '../utils/creatorChrome';
import { SECONDARY_ACTION } from './feedback/feedbackChrome';

interface DraftVersionsModalProps {
  conflict?: AccountDraft;
  localText: string;
  copies: AccountCopy[];
  onKeepThisVersion: () => void;
  onUseOtherVersion: () => void;
  onUseCopy: (copyId: string) => void;
  onDeleteCopy: (copyId: string) => void;
  onClose: () => void;
}

const wordCount = (text: string): string => {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return `${words} ${words === 1 ? 'word' : 'words'}`;
};

const whenSaved = (iso: string): string =>
  new Date(iso).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });

/** A version's words, whole and in the reading face, on the ground they were written on. */
const Words: React.FC<{ text: string; label: string; className: string }> = ({
  text,
  label,
  className,
}) => (
  // Focusable, so a keyboard user can scroll a long response.
  <div
    role="group"
    aria-label={label}
    tabIndex={0}
    className={`overflow-y-auto custom-scrollbar whitespace-pre-wrap break-words bg-surface-inset px-4 py-3 font-serif text-base leading-relaxed text-[rgb(var(--color-text-primary))] ${className}`}
  >
    {text.trim() ? (
      text
    ) : (
      <span className="font-sans text-sm text-[rgb(var(--color-text-muted))]">Nothing written</span>
    )}
  </div>
);

const CARD =
  'flex min-w-0 flex-col overflow-hidden rounded-panel border border-slate-300 dark:border-white/10';

/**
 * The versions of one response, read in full before the student picks (#619). Two devices'
 * words sit side by side when they disagree; otherwise it lists the copies kept from earlier
 * choices. Nothing chosen here loses words, and the one action that does, deleting a copy,
 * asks first.
 */
const DraftVersionsModal: React.FC<DraftVersionsModalProps> = ({
  conflict,
  localText,
  copies,
  onKeepThisVersion,
  onUseOtherVersion,
  onUseCopy,
  onDeleteCopy,
  onClose,
}) => {
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  const backdrop = useBackdropDismiss(onClose);
  useEscapeKey(true, onClose);
  useScrollLock(true);

  const choose = (action: () => void) => () => {
    onClose();
    action();
  };

  const versions = conflict
    ? [
        {
          id: 'this',
          name: 'This device',
          detail: wordCount(localText),
          text: localText,
          action: "Keep this device's version",
          onChoose: onKeepThisVersion,
        },
        {
          id: 'other',
          name: 'Other device',
          detail: `${wordCount(conflict.text)}, saved ${whenSaved(conflict.updatedAt)}`,
          text: conflict.text,
          action: "Use the other device's version",
          onChoose: onUseOtherVersion,
        },
      ]
    : [];

  return createPortal(
    <div className={CREATOR_BACKDROP} {...backdrop}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="draft-versions-title"
        aria-describedby="draft-versions-note"
        className={`${CREATOR_SHELL} ${conflict ? 'max-w-5xl' : 'max-w-3xl'}`}
      >
        <header className={CREATOR_HEADER}>
          <div className={CREATOR_ICON_TILE}>
            <Files className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="draft-versions-title" className={CREATOR_TITLE}>
              {conflict ? 'Choose a version' : 'Kept copies'}
            </h2>
            <p
              id="draft-versions-note"
              className="mt-2 text-sm text-[rgb(var(--color-text-secondary))]"
            >
              {conflict
                ? 'You wrote on two devices. The version you do not choose is kept as a copy, so no words are lost.'
                : 'If you use a copy, the words in your response now are kept as a copy first.'}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className={CREATOR_CLOSE}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        {conflict ? (
          <div className={`${CREATOR_BODY} grid gap-4 md:grid-cols-2`}>
            {versions.map((version) => (
              <section key={version.id} aria-label={version.name} className={CARD}>
                <div className="px-4 py-3">
                  <h3 className="text-sm font-semibold text-[rgb(var(--color-text-primary))]">
                    {version.name}
                  </h3>
                  <p className="mt-0.5 text-xs text-[rgb(var(--color-text-secondary))]">
                    {version.detail}
                  </p>
                </div>
                <Words
                  text={version.text}
                  label={`${version.name}: response`}
                  className="flex-1 min-h-[8rem] max-h-[28dvh] md:max-h-[46dvh]"
                />
                <div className="p-3">
                  <button
                    type="button"
                    onClick={choose(version.onChoose)}
                    className={`${SECONDARY_ACTION} w-full`}
                  >
                    {version.action}
                  </button>
                </div>
              </section>
            ))}
          </div>
        ) : (
          <ul className={`${CREATOR_BODY} space-y-4`}>
            {copies.map((copy) => (
              <li key={copy.id} className={CARD}>
                <div className="flex flex-wrap items-center gap-2 py-2 pl-4 pr-2">
                  <p className="min-w-0 flex-1 basis-40 text-xs text-[rgb(var(--color-text-secondary))]">
                    <span className="font-semibold text-[rgb(var(--color-text-primary))]">
                      {wordCount(copy.text)}
                    </span>
                    , kept {whenSaved(copy.keptAt)}
                  </p>
                  {deletingId === copy.id ? (
                    <div role="group" aria-label="Delete this copy?" className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setDeletingId(null)}
                        className={CREATOR_SECONDARY_BUTTON}
                      >
                        Keep it
                      </button>
                      <button
                        type="button"
                        // The button that opened this is gone, so the focus moves to its answer.
                        autoFocus
                        onClick={() => {
                          setDeletingId(null);
                          if (copies.length === 1) onClose();
                          onDeleteCopy(copy.id);
                        }}
                        className="min-h-11 sm:min-h-0 rounded-xl bg-red-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[rgb(var(--color-bg-surface))]"
                      >
                        Delete for good
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={choose(() => onUseCopy(copy.id))}
                        className={SECONDARY_ACTION}
                      >
                        Use this copy
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingId(copy.id)}
                        aria-label="Delete this kept copy"
                        title="Delete this kept copy"
                        className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[rgb(var(--color-text-secondary))] transition-colors hover:bg-red-500/10 hover:text-red-700 dark:hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
                <Words text={copy.text} label="Kept response" className="max-h-52" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>,
    document.body
  );
};

export default DraftVersionsModal;
