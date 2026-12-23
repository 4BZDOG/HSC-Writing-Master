import { useEffect, useState } from 'react';
import { isSoftKeyboardOpen, nextBaseline } from '../utils/softKeyboard';

export interface SoftKeyboardState {
  /** A touch keyboard is covering the bottom of the screen. */
  open: boolean;
  /** While open, the page height from before the keyboard came up. */
  heldHeight: number | null;
  /** The visible height right now, in CSS pixels. Changes as the keyboard animates. */
  visualHeight: number;
}

const initial = (): SoftKeyboardState => ({
  open: false,
  heldHeight: null,
  visualHeight: typeof window === 'undefined' ? 0 : Math.round(window.innerHeight),
});

/**
 * Whether an on-screen keyboard is up, and the page height it is holding. The
 * rules are in utils/softKeyboard.ts; this only reads the browser and keeps the
 * result in state, so a component re-renders when the keyboard comes or goes.
 */
export const useSoftKeyboard = (): SoftKeyboardState => {
  const [state, setState] = useState<SoftKeyboardState>(initial);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const coarse =
      typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
    const viewport = window.visualViewport ?? null;
    let baseline = window.innerHeight;
    let width = window.innerWidth;

    const read = () => {
      // A mouse never brings up a keyboard. Returning here, before any state is
      // set, keeps a desktop window drag from re-rendering the writing card.
      if (!coarse?.matches) return;
      const widthChanged = window.innerWidth !== width;
      width = window.innerWidth;
      const visualHeight = Math.round(viewport?.height ?? window.innerHeight);
      const open = isSoftKeyboardOpen({
        coarse: true,
        visualHeight,
        visualScale: viewport?.scale ?? 1,
        baseline,
      });
      baseline = nextBaseline(baseline, window.innerHeight, open, widthChanged);
      setState((previous) => {
        const heldHeight = open ? baseline : null;
        if (
          previous.open === open &&
          previous.heldHeight === heldHeight &&
          previous.visualHeight === visualHeight
        ) {
          return previous;
        }
        return { open, heldHeight, visualHeight };
      });
    };

    read();
    window.addEventListener('resize', read);
    window.addEventListener('orientationchange', read);
    viewport?.addEventListener('resize', read);
    viewport?.addEventListener('scroll', read);
    return () => {
      window.removeEventListener('resize', read);
      window.removeEventListener('orientationchange', read);
      viewport?.removeEventListener('resize', read);
      viewport?.removeEventListener('scroll', read);
    };
  }, []);

  return state;
};
