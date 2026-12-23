import React from 'react';

interface DraftWordsProps {
  text: string;
  label: string;
  className?: string;
}

/** A response's words, whole and in the reading face, on the ground they were written on. */
const DraftWords: React.FC<DraftWordsProps> = ({ text, label, className = '' }) => (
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

export default DraftWords;
