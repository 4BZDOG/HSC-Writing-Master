import { describe, it, expect } from 'vitest';
import {
  KEYBOARD_ALIGN_GAP,
  KEYBOARD_MIN_HEIGHT,
  isSoftKeyboardOpen,
  keyboardAlignDelta,
  nextBaseline,
} from '../../utils/softKeyboard';
import {
  FREE_CARD_FLOOR,
  MAX_CARD_HEIGHT,
  MIN_CARD_HEIGHT,
  freeCardMaxHeightAt,
  freeCardMinHeightAt,
} from '../../utils/layoutConstants';

/**
 * The keyboard rules. A phone's 844px page with a 340px keyboard leaves 504px
 * visible; the rules must call that open and must not call an address bar, a
 * pinch-zoomed page or a mouse window open.
 */
describe('isSoftKeyboardOpen', () => {
  const phone = { coarse: true, visualScale: 1, baseline: 844 };

  it('is open when a finger-driven page loses a keyboard-sized strip', () => {
    expect(isSoftKeyboardOpen({ ...phone, visualHeight: 504 })).toBe(true);
  });

  it('is shut for an address bar, which moves the page by about 50px', () => {
    expect(isSoftKeyboardOpen({ ...phone, visualHeight: 844 - 50 })).toBe(false);
  });

  it('is shut at the edge of the threshold, and open just past it', () => {
    expect(isSoftKeyboardOpen({ ...phone, visualHeight: 844 - KEYBOARD_MIN_HEIGHT })).toBe(true);
    expect(isSoftKeyboardOpen({ ...phone, visualHeight: 844 - KEYBOARD_MIN_HEIGHT + 1 })).toBe(
      false
    );
  });

  it('is never open with a mouse, however short the window is made', () => {
    expect(isSoftKeyboardOpen({ ...phone, coarse: false, visualHeight: 300 })).toBe(false);
  });

  it('is shut when the page is pinch-zoomed, which shrinks the visual viewport', () => {
    expect(isSoftKeyboardOpen({ ...phone, visualScale: 2, visualHeight: 422 })).toBe(false);
  });
});

describe('nextBaseline', () => {
  it('holds while the keyboard is up, so the page is measured as it was', () => {
    expect(nextBaseline(844, 504, true, false)).toBe(844);
  });

  it('follows a taller window while the keyboard is down', () => {
    expect(nextBaseline(760, 844, false, false)).toBe(844);
  });

  it('does not fall back when the window shrinks with the keyboard down', () => {
    expect(nextBaseline(844, 760, false, false)).toBe(844);
  });

  it('starts again on a change of width, which is a rotation or a split screen', () => {
    expect(nextBaseline(844, 390, true, true)).toBe(390);
    expect(nextBaseline(844, 600, false, true)).toBe(600);
  });
});

describe('keyboardAlignDelta', () => {
  it('scrolls the writing area up so it starts just under the header', () => {
    // Body at 358px, header ends at 64px: move the page up by 358 - (64 + gap).
    expect(keyboardAlignDelta(358, 64)).toBe(358 - (64 + KEYBOARD_ALIGN_GAP));
  });

  it('scrolls back down when the writing area is hidden above the header', () => {
    expect(keyboardAlignDelta(10, 64)).toBe(10 - (64 + KEYBOARD_ALIGN_GAP));
  });

  it('does nothing once the writing area is already in place', () => {
    expect(keyboardAlignDelta(64 + KEYBOARD_ALIGN_GAP + 1, 64)).toBe(0);
  });
});

/**
 * The px helpers must give the same limits as the CSS strings they stand in
 * for while a keyboard is up: the strings use `100vh`, the helpers take the
 * held height, and both use the same floor and ceiling.
 */
describe('free card limits at a held page height', () => {
  it('floors the card at the old minimum on a short page, not collapsing it', () => {
    expect(freeCardMinHeightAt(300)).toBe(FREE_CARD_FLOOR);
    expect(freeCardMaxHeightAt(300)).toBe(FREE_CARD_FLOOR);
  });

  it('keeps the writing area in view on a phone once the keyboard is up', () => {
    // 844px held page: the card fills the page less the header, as it did before.
    expect(freeCardMaxHeightAt(844)).toBe(748);
    expect(freeCardMinHeightAt(844)).toBe(MIN_CARD_HEIGHT);
  });

  it('caps the card at the absolute ceiling on a very tall page', () => {
    expect(freeCardMaxHeightAt(2000)).toBe(MAX_CARD_HEIGHT);
  });
});
