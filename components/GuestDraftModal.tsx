import React from 'react';
import { createPortal } from 'react-dom';
import { PenLine, X } from 'lucide-react';
import { useBackdropDismiss } from '../hooks/useBackdropDismiss';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import type { GuestDraft } from '../utils/guestDraft';
import {
  CREATOR_BACKDROP,
  CREATOR_BODY,
  CREATOR_CLOSE,
  CREATOR_FOOTER,
  CREATOR_HEADER,
  CREATOR_ICON_TILE,
  CREATOR_PRIMARY_BUTTON,
  CREATOR_SECONDARY_BUTTON,
  CREATOR_SHELL,
  CREATOR_TITLE,
} from '../utils/creatorChrome';
import DraftWords from './DraftWords';

interface GuestDraftModalProps {
  draft: GuestDraft;
  hasResponse: boolean;
  onUse: () => void;
  onLeaveOut: () => void;
  onClose: () => void;
}

/** The guest's words, read in full before they go into the account. Closing decides nothing. */
const GuestDraftModal: React.FC<GuestDraftModalProps> = ({
  draft,
  hasResponse,
  onUse,
  onLeaveOut,
  onClose,
}) => {
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  const backdrop = useBackdropDismiss(onClose);
  useEscapeKey(true, onClose);
  useScrollLock(true);

  const writtenBy = new Date(draft.at).toLocaleTimeString('en-AU', { timeStyle: 'short' });
  const choose = (action: () => void) => () => {
    onClose();
    action();
  };

  return createPortal(
    <div className={CREATOR_BACKDROP} {...backdrop}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guest-draft-title"
        aria-describedby="guest-draft-note"
        className={`${CREATOR_SHELL} max-w-2xl`}
      >
        <header className={CREATOR_HEADER}>
          <div className={CREATOR_ICON_TILE}>
            <PenLine className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="guest-draft-title" className={CREATOR_TITLE}>
              Is this your writing?
            </h2>
            <p
              id="guest-draft-note"
              className="mt-2 text-sm text-[rgb(var(--color-text-secondary))]"
            >
              Someone wrote this as a guest in this browser, up to {writtenBy}. Add it to your
              account only if the words are yours.
              {hasResponse && ' Your response already has words, so these go below them.'}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className={CREATOR_CLOSE}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        <div className={CREATOR_BODY}>
          <DraftWords
            text={draft.text}
            label="Guest response"
            className="max-h-[46dvh] rounded-panel border border-slate-300 dark:border-white/10"
          />
        </div>

        <footer className={CREATOR_FOOTER}>
          <button type="button" onClick={choose(onLeaveOut)} className={CREATOR_SECONDARY_BUTTON}>
            Leave it out
          </button>
          <button type="button" onClick={choose(onUse)} className={CREATOR_PRIMARY_BUTTON}>
            {hasResponse ? 'Add below my response' : 'Use these words'}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
};

export default GuestDraftModal;
