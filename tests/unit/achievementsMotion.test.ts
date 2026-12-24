import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * The achievements, the milestone card and the dashboard's drawn parts (index.css).
 * The global reduced-motion rule shortens each run but not its delay, so every
 * class with a stagger has to be named in the block that drops its delay. A reader
 * who asked for no motion should see the finished state at once.
 */

const css = readFileSync(resolve(__dirname, '../../index.css'), 'utf8');

const reducedBlocks = (): string[] =>
  css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}\n/g) ?? [];

describe('achievement and milestone motion', () => {
  it('drops the stagger delay under reduced motion for every staggered class', () => {
    const block = reducedBlocks().find((b) => b.includes('.achievement-card'));
    expect(block, 'no reduced-motion block names .achievement-card').toBeTruthy();
    for (const cls of [
      '.achievement-card',
      '.grow-x',
      '.milestone-card',
      '.milestone-medal',
      '.milestone-ring',
      '.milestone-dot',
      '.dashboard-trend-dot',
    ]) {
      expect(block, `${cls} is not in the reduced-motion block`).toContain(cls);
    }
    expect(block).toMatch(/animation-delay: 0ms !important;/);
  });

  it('hides the burst decoration under reduced motion', () => {
    const block = reducedBlocks().find((b) => b.includes('.milestone-ring'))!;
    expect(block).toMatch(/\.milestone-ring,\s*\.milestone-dot\s*\{\s*display: none;/);
  });

  it('ends every one-off animation on the resting style, so the finished card keeps its hover', () => {
    // `backwards` fill only holds the first frame during the delay; `both` would hold
    // the last keyframe forever and override the card's own hover and focus styles.
    expect(css).toMatch(/\.achievement-card \{\s*animation: achievement-rise [^;]*backwards;/);
    expect(css).toMatch(/\.grow-x \{[\s\S]*?animation: grow-x [^;]*backwards;/);
  });

  it('gives the milestone card its entrance and medal pop', () => {
    expect(css).toMatch(/\.milestone-card \{\s*animation: milestone-card-in/);
    expect(css).toMatch(/\.milestone-medal \{\s*animation: milestone-medal-pop/);
  });
});
