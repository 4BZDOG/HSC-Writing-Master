import React from 'react';
import { createPortal } from 'react-dom';
import { Clipboard, Compass, GraduationCap, X } from 'lucide-react';
import { useBackdropDismiss } from '../hooks/useBackdropDismiss';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import type { WritingMode } from '../types';

interface AssignmentLinkModalProps {
  onClose: () => void;
  onCopy: (mode: WritingMode) => void;
}

const modes = [
  {
    value: 'coach',
    label: 'Coach Mode',
    detail: 'Sample answers and writing guidance',
    icon: Compass,
  },
  {
    value: 'exam',
    label: 'Exam Mode',
    detail: 'Timed writing with samples hidden',
    icon: GraduationCap,
  },
] as const;

const AssignmentLinkModal = ({ onClose, onCopy }: AssignmentLinkModalProps) => {
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  const backdrop = useBackdropDismiss(onClose);
  useEscapeKey(true, onClose);
  useScrollLock(true);

  return createPortal(
    <div
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      {...backdrop}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-assignment-heading"
        tabIndex={-1}
        className="w-full max-w-md rounded-2xl border border-[rgb(var(--color-border-secondary))] bg-surface p-5 shadow-lg"
      >
        <header className="flex items-center justify-between gap-3">
          <h2 id="share-assignment-heading" className="text-xl font-bold">
            Share assignment link
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-surface-inset"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </header>
        <div className="mt-2 space-y-2">
          {modes.map(({ value, label, detail, icon: Icon }) => (
            <button
              type="button"
              key={value}
              aria-label={`Copy ${label} link`}
              onClick={() => onCopy(value)}
              className="flex w-full items-center gap-3 rounded-xl border border-[rgb(var(--color-border-secondary))] px-3 py-2.5 text-left hover:bg-surface-inset"
            >
              <Icon className="size-5 shrink-0" aria-hidden="true" />
              <span className="flex-1">
                <span className="block font-semibold">{label}</span>
                <span className="block text-sm text-[rgb(var(--color-text-secondary))]">
                  {detail}
                </span>
              </span>
              <Clipboard className="size-4 shrink-0" aria-hidden="true" />
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-[rgb(var(--color-text-secondary))]">
          If Exam Mode is unavailable on a student’s plan, the question opens in Coach Mode.
        </p>
      </div>
    </div>,
    document.body
  );
};

export default AssignmentLinkModal;
