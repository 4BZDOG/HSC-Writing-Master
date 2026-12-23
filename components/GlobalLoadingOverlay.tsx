import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import LoadingIndicator from './LoadingIndicator';
import { useScrollLock } from '../hooks/useScrollLock';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface GlobalLoadingOverlayProps {
  message: string | null;
  error?: string | null;
}

const GlobalLoadingOverlay: React.FC<GlobalLoadingOverlayProps> = ({ message, error }) => {
  const [showError, setShowError] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  // The error stays until the reader closes it. It used to hide itself after five
  // seconds, which is shorter than it takes to read a usage-limit message, and a
  // student who looked away lost the only explanation for a stalled marking. A new
  // error shows again; the same one does not come back once it is closed.
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setShowError(!!error);
  }, [error]);

  const isErrorState = !!(error && showError);
  const shouldShow = message || isErrorState;

  // Keyboard users land on the close button, and Escape closes the error too.
  useEffect(() => {
    if (isErrorState) closeRef.current?.focus();
  }, [isErrorState]);
  useEscapeKey(isErrorState, () => setShowError(false));

  // Nothing behind a blocking wait should move — least of all a page the
  // student can no longer interact with.
  useScrollLock(!!shouldShow);

  // Guard against rendering before body is available or component is mounted
  if (!shouldShow || !mounted || typeof document === 'undefined' || !document.body) return null;

  return createPortal(
    <div className="ai-wait-stage ai-wait-veil fixed inset-0 z-loading bg-white/80 dark:bg-[rgb(var(--color-bg-base))]/75 backdrop-blur-xl flex items-center justify-center p-4 animate-fade-in cursor-wait">
      <div className="relative">
        <LoadingIndicator message={message} error={error} isError={isErrorState} />

        {/* Close button for error state */}
        {isErrorState && (
          <button
            ref={closeRef}
            type="button"
            onClick={() => setShowError(false)}
            /* z-20 is preventive, not a fix: this button already paints above
               the `absolute inset-0` glow behind it, because it comes later
               and neither declares a z-index. Two other modals had exactly
               this shape with a `relative z-10` sibling AFTER the button and
               were silently unclickable, so the rule is declared rather than
               left to DOM order. Enforced by
               tests/unit/modalCloseButtonStacking.test.ts. */
            className="absolute top-3 right-3 z-20 p-1.5 rounded-full hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors text-[rgb(var(--color-text-muted))]"
            aria-label="Close this message"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>,
    document.body
  );
};

export default GlobalLoadingOverlay;
