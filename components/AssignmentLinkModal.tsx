import React from 'react';
import { createPortal } from 'react-dom';
import { Compass, Copy, GraduationCap, Link2, X } from 'lucide-react';
import { useBackdropDismiss } from '../hooks/useBackdropDismiss';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import type { WritingMode } from '../types';
import {
  CREATOR_BACKDROP,
  CREATOR_BODY,
  CREATOR_CLOSE,
  CREATOR_HEADER,
  CREATOR_ICON_TILE,
  CREATOR_SHELL,
  CREATOR_TITLE,
  creatorChoice,
} from '../utils/creatorChrome';

interface AssignmentLinkModalProps {
  onClose: () => void;
  onCopy: (mode: WritingMode) => void;
}

const modes = [
  {
    value: 'coach',
    label: 'Coach Mode',
    detail: 'Students see sample answers and writing guidance.',
    icon: Compass,
  },
  {
    value: 'exam',
    label: 'Exam Mode',
    detail: 'Students write to a clock, with samples hidden.',
    icon: GraduationCap,
  },
] as const;

const AssignmentLinkModal = ({ onClose, onCopy }: AssignmentLinkModalProps) => {
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  const backdrop = useBackdropDismiss(onClose);
  useEscapeKey(true, onClose);
  useScrollLock(true);

  return createPortal(
    <div className={CREATOR_BACKDROP} {...backdrop}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-assignment-heading"
        tabIndex={-1}
        className={`${CREATOR_SHELL} max-w-xl`}
      >
        <header className={CREATOR_HEADER}>
          <div className={CREATOR_ICON_TILE}>
            <Link2 className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="share-assignment-heading" className={CREATOR_TITLE}>
              Share assignment link
            </h2>
            <p className="mt-2 text-sm text-[rgb(var(--color-text-secondary))]">
              The link opens this question. Choose how students will write.
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className={CREATOR_CLOSE}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>
        <div className={`${CREATOR_BODY} space-y-3`}>
          {modes.map(({ value, label, detail, icon: Icon }) => (
            <button
              type="button"
              key={value}
              aria-label={`Copy ${label} link`}
              onClick={() => onCopy(value)}
              className={`${creatorChoice(false)} group flex w-full items-center gap-4 p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
            >
              <span className={CREATOR_ICON_TILE}>
                <Icon className="w-5 h-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-[rgb(var(--color-text-primary))]">
                  {label}
                </span>
                <span className="mt-0.5 block text-sm text-[rgb(var(--color-text-secondary))]">
                  {detail}
                </span>
              </span>
              <span className="t-label inline-flex shrink-0 items-center gap-2 text-indigo-700 dark:text-indigo-300">
                <Copy className="w-4 h-4" aria-hidden="true" />
                <span className="max-sm:sr-only">Copy link</span>
              </span>
            </button>
          ))}
          <p className="pt-1 text-xs leading-relaxed text-[rgb(var(--color-text-muted))]">
            If Exam Mode is not on a student’s plan, the question opens in Coach Mode.
          </p>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default AssignmentLinkModal;
