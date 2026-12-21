import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { POST_MARKING_HEADER } from '../../components/feedback/feedbackChrome';

/**
 * The jagged top corners on the marking feedback window.
 *
 * With a `border-2` frame the coloured header was clipped to the padding edge's
 * 30px curve while the border drew its own 32px one, and the window's white
 * ground showed through between them round each corner. Every modal with a
 * coloured head now draws its frame as a `.frame-ring` overlay instead, so the
 * head runs to the outer edge and the ring covers the join.
 */
const FRAMED_MODALS = [
  'components/EvaluationResultModal.tsx',
  'components/ImprovementReviewModal.tsx',
  'components/CourseUnlockModal.tsx',
  'components/UpgradeModal.tsx',
  'components/FlagContentModal.tsx',
  'components/OutcomeDetailModal.tsx',
  'components/CommandTermGuideModal.tsx',
];

const source = (file: string) => readFileSync(resolve(__dirname, '../..', file), 'utf8');

/** The class list of the window: the first className carrying the surface radius. */
const windowClasses = (file: string) => {
  const match = source(file).match(/className=[{"`]+([^"`]*\brounded-surface\b[^"`]*)/);
  return match ? match[1] : '';
};

describe('modal frame ring', () => {
  it.each(FRAMED_MODALS)('%s draws its frame as an overlay ring, not a border', (file) => {
    const classes = windowClasses(file);
    expect(classes).toMatch(/\bframe-ring\b/);
    expect(classes).not.toMatch(/\bborder-2\b/);
    expect(classes).toMatch(/\boverflow-hidden\b/);
  });

  it('runs the post-marking header to the outer radius, under the ring', () => {
    expect(POST_MARKING_HEADER).toMatch(/\brounded-t-surface\b/);
    expect(POST_MARKING_HEADER).not.toContain('rounded-t-surface-inner');
  });

  it('paints the ring above the header and footer and clips it to the window curve', () => {
    const css = source('index.css');
    const rule = css.match(/\.frame-ring::after\s*{([^}]*)}/);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/border:\s*2px solid/);
    expect(rule![1]).toMatch(/border-color:\s*inherit/);
    expect(rule![1]).toMatch(/border-radius:\s*inherit/);
    expect(rule![1]).toMatch(/pointer-events:\s*none/);
    expect(rule![1]).toMatch(/z-index:\s*30/);
  });
});
