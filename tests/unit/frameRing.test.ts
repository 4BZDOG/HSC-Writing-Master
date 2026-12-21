import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { POST_MARKING_HEADER } from '../../components/feedback/feedbackChrome';
import { CARD_FOOTER_BOX, CARD_HEADER_BOX } from '../../utils/cardChrome';

/**
 * The jagged corners where a coloured head meets a 2px frame.
 *
 * With a `border-2` frame the coloured header was clipped to the padding edge's
 * 30px curve while the border drew its own 32px one, and the box's white
 * ground showed through between them round each corner. Every modal with a
 * coloured head, and both workspace cards, now draw the frame as a
 * `.frame-ring` overlay instead, so the head runs to the outer edge and the
 * ring covers the join.
 */
const FRAMED_BOXES = [
  'components/EvaluationResultModal.tsx',
  'components/ImprovementReviewModal.tsx',
  'components/CourseUnlockModal.tsx',
  'components/UpgradeModal.tsx',
  'components/FlagContentModal.tsx',
  'components/OutcomeDetailModal.tsx',
  'components/CommandTermGuideModal.tsx',
  // The workspace cards: the writing card and the question card.
  'components/Editor.tsx',
  'components/PromptDisplay.tsx',
];

const source = (file: string) => readFileSync(resolve(__dirname, '../..', file), 'utf8');

/** The class list of the box: the first className carrying the outer surface radius. */
const boxClasses = (file: string) => {
  const match = source(file).match(/className=[{"`]+([^"`]*\brounded-surface(?![-\w])[^"`]*)/);
  return match ? match[1] : '';
};

describe('frame ring on modals and workspace cards', () => {
  it.each(FRAMED_BOXES)('%s draws its frame as an overlay ring, not a border', (file) => {
    const classes = boxClasses(file);
    expect(classes).toMatch(/\bframe-ring\b/);
    expect(classes).not.toMatch(/\bborder-2\b/);
    expect(classes).toMatch(/\boverflow-hidden\b/);
  });

  it.each([
    ['POST_MARKING_HEADER', POST_MARKING_HEADER, 't'],
    ['CARD_HEADER_BOX', CARD_HEADER_BOX, 't'],
    ['CARD_FOOTER_BOX', CARD_FOOTER_BOX, 'b'],
  ])('runs %s to the outer radius, under the ring', (_name, classes, side) => {
    expect(classes).toMatch(new RegExp(`\\brounded-${side}-surface(?![-\\w])`));
    expect(classes).not.toContain(`rounded-${side}-surface-inner`);
  });

  it('paints the ring above everything in the box, the z-50 wait veil included', () => {
    const css = source('index.css');
    const rule = css.match(/\.frame-ring::after\s*{([^}]*)}/);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/border:\s*2px solid/);
    expect(rule![1]).toMatch(/border-color:\s*inherit/);
    expect(rule![1]).toMatch(/border-radius:\s*inherit/);
    expect(rule![1]).toMatch(/pointer-events:\s*none/);
    expect(rule![1]).toMatch(/z-index:\s*60/);
  });
});
