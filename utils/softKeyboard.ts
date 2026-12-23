/**
 * The on-screen keyboard on a touch device, read from the visual viewport.
 *
 * A keyboard covers the bottom of the screen, and a student who is typing needs
 * the writing area to stay above it. Browsers disagree about what the keyboard
 * does to the page: Chrome with `interactive-widget=resizes-content` shrinks the
 * layout viewport too, so anything sized to `100vh` shrinks with it, and iOS
 * Safari leaves the layout viewport alone and only shrinks the visual one. The
 * visual viewport shrinks in both cases, so that is what this reads, and the
 * height the page had before the keyboard came up is what the cards hold on to.
 *
 * Pure functions only, so the rules can be tested without a browser. The hook
 * that reads the browser is in hooks/useSoftKeyboard.ts.
 */

/**
 * The shortest drop in visible height that counts as a keyboard. A phone's own
 * address bar moves the viewport by about 50px, and that is not a keyboard. The
 * smallest on-screen keyboard is well over 150px.
 */
export const KEYBOARD_MIN_HEIGHT = 150;

/** Space kept between the app's header and the writing area once it is aligned. */
export const KEYBOARD_ALIGN_GAP = 8;

/** A scroll smaller than this is not worth making. */
const ALIGN_TOLERANCE = 2;

export interface KeyboardReading {
  /** The primary pointer is a finger (`pointer: coarse`). */
  coarse: boolean;
  /** Height of the visual viewport, in CSS pixels. */
  visualHeight: number;
  /** Pinch-zoom scale of the visual viewport. A zoomed page is not a keyboard. */
  visualScale: number;
  /** The page height without a keyboard, from before it came up. */
  baseline: number;
}

/**
 * Whether a touch keyboard is covering the screen.
 *
 * Needs a finger, a page that is not pinch-zoomed, and a visible height at least
 * `KEYBOARD_MIN_HEIGHT` short of the baseline. A mouse-driven window that is
 * resized never counts, however short it is made.
 */
export const isSoftKeyboardOpen = (reading: KeyboardReading): boolean =>
  reading.coarse &&
  Math.abs(reading.visualScale - 1) < 0.01 &&
  reading.baseline - reading.visualHeight >= KEYBOARD_MIN_HEIGHT;

/**
 * The baseline for the next reading. While the keyboard is up it holds, so the
 * page is measured as it was before. Otherwise it follows the window, so a
 * taller screen (a rotated phone, a closed address bar) is picked up. A change
 * of width is a rotation or a split screen, and starts the baseline again.
 */
export const nextBaseline = (
  previous: number,
  innerHeight: number,
  keyboardOpen: boolean,
  widthChanged: boolean
): number => {
  if (widthChanged) return innerHeight;
  if (keyboardOpen) return previous;
  return Math.max(previous, innerHeight);
};

/**
 * How far to scroll the window so the writing area's top sits just under the
 * app's header. Zero when it already does, within a pixel or two.
 */
export const keyboardAlignDelta = (bodyTop: number, headerBottom: number): number => {
  const delta = bodyTop - (headerBottom + KEYBOARD_ALIGN_GAP);
  return Math.abs(delta) <= ALIGN_TOLERANCE ? 0 : Math.round(delta);
};
