import { describe, it, expect } from 'vitest';
import { MAX_REFERENCE_SAMPLES, referenceSamplesFor } from '../../utils/referenceSamples';

const sample = (mark: number, prescribedText?: string, derivedFromStudent?: boolean) => ({
  mark,
  prescribedText,
  derivedFromStudent,
});
const TEXTS = ['Vertigo', 'Kenneth Slessor', 'Nineteen Eighty-Four', 'Rainbow’s End', 'Feed'];
const LADDERS = TEXTS.flatMap((t) => [sample(20, t), sample(12, t), sample(5, t)]);

describe('referenceSamplesFor', () => {
  it('sends a short list whole, lowest mark first', () => {
    expect(referenceSamplesFor([sample(4), sample(1), sample(3)], '').map((s) => s.mark)).toEqual([
      1, 3, 4,
    ]);
  });

  it('sends the ladder on the text the answer is about', () => {
    const chosen = (answer: string) =>
      referenceSamplesFor(LADDERS, answer).map((s) => `${s.prescribedText} ${s.mark}`);
    expect(chosen('Slessor feeds the reader an image of time.')).toEqual([
      'Kenneth Slessor 5',
      'Kenneth Slessor 12',
      'Kenneth Slessor 20',
    ]);
    // A straight apostrophe in the answer, a curly one in the library.
    expect(chosen("In Rainbow's End, Harrison uses staging.")[0]).toBe('Rainbow’s End 5');
  });

  it('spreads over the marks when the answer names no text', () => {
    const marks = referenceSamplesFor(LADDERS, 'The composer shows fear.').map((s) => s.mark);
    expect(marks).toEqual([5, 5, 12, 12, 20, 20]);
  });

  it('keeps the lowest and highest when there are more marks than places', () => {
    const marks = referenceSamplesFor(
      Array.from({ length: 15 }, (_, i) => sample(i + 1)),
      ''
    ).map((s) => s.mark);
    expect(marks).toHaveLength(MAX_REFERENCE_SAMPLES);
    expect([marks[0], marks[5]]).toEqual([1, 15]);
  });

  it('puts a written sample ahead of a saved rewrite of a student’s answer', () => {
    const chosen = referenceSamplesFor(
      [...Array.from({ length: 8 }, () => sample(3, undefined, true)), sample(3), sample(1)],
      ''
    );
    expect(chosen).toHaveLength(MAX_REFERENCE_SAMPLES);
    expect(chosen.filter((s) => !s.derivedFromStudent).map((s) => s.mark)).toEqual([1, 3]);
  });
});
