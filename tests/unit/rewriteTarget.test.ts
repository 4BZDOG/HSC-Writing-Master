import { describe, it, expect } from 'vitest';
import { rewriteSampleNote, rewriteTarget } from '../../components/feedback/rewriteText';
import { getBandForMark, getNextLevelTarget } from '../../data/commandTerms';
import type { EvaluationResult } from '../../types';
import { bandOnGuide, nextLevelOnGuide } from '../../utils/guideBands';

/**
 * The rewrite's mark and band are read by the review header, the report and the
 * saved exemplar. They used to be worked out three different ways, and the header
 * could promise a band the report did not give. `rewriteTarget` is the one answer.
 *
 * Tier 2 (DESCRIBE) tops out at Band 2; Tier 4 (ANALYSE) at Band 4.
 */
const DESCRIBE = 2;
const ANALYSE = 4;

type Revised = NonNullable<EvaluationResult['revisedAnswer']>;

describe('rewriteTarget', () => {
  it('uses the mark the structured rewrite reports, and derives its band from that mark', () => {
    const revised: Revised = { text: 'A fuller answer.', mark: 6, keyChanges: [] };

    const target = rewriteTarget(revised, 4, 8, ANALYSE);

    expect(target.mark).toBe(6);
    expect(target.band).toBe(getBandForMark(6, 8, ANALYSE));
  });

  it('ignores a band the model reports and derives it from the mark instead', () => {
    // 3/8 is Band 2 on a Tier 4 verb. The model said Band 3, and the header must
    // not repeat that: the band follows the mark, the same as the marker's own rule.
    const revised: Revised = { text: 'A fuller answer.', mark: 3, band: 3, keyChanges: [] };

    expect(rewriteTarget(revised, 1, 8, ANALYSE)).toEqual({
      mark: 3,
      band: getBandForMark(3, 8, ANALYSE),
    });
    expect(rewriteTarget(revised, 1, 8, ANALYSE).band).toBe(2);
  });

  it('never reports a band above the verb ceiling, even when the model asks for one', () => {
    // A DESCRIBE question cannot reach Band 5. The model's band of 5 must not
    // leak into the header, the modal or the saved exemplar.
    const revised: Revised = { text: 'A fuller answer.', mark: 8, band: 5, keyChanges: [] };

    const target = rewriteTarget(revised, 4, 8, DESCRIBE);

    expect(target.band).toBe(2);
    expect(target.band).toBe(getBandForMark(target.mark, 8, DESCRIBE));
  });

  it('clamps a reported mark above the total to the total', () => {
    const revised: Revised = { text: 'A fuller answer.', mark: 12, keyChanges: [] };

    const target = rewriteTarget(revised, 4, 8, ANALYSE);

    expect(target.mark).toBe(8);
    expect(target.band).toBe(getBandForMark(8, 8, ANALYSE));
  });

  it('clamps a negative reported mark to zero', () => {
    const revised: Revised = { text: 'A fuller answer.', mark: -3, keyChanges: [] };

    expect(rewriteTarget(revised, 4, 8, ANALYSE)).toEqual({ mark: 0, band: 1 });
  });

  it('falls back to the briefed next-level target for the plain-string form', () => {
    const next = getNextLevelTarget(4, 8, ANALYSE);

    const target = rewriteTarget('A fuller answer.', 4, 8, ANALYSE);

    expect(target.mark).toBe(next.targetMark);
    expect(target.band).toBe(getBandForMark(next.targetMark, 8, ANALYSE));
  });

  it('falls back to the briefed next-level target when the structured form has no mark', () => {
    // The structured form the prompt asks for omits the mark, so this is the
    // common case in production, not an edge.
    const revised: Revised = { text: 'A fuller answer.', keyChanges: ['Named the term.'] };
    const next = getNextLevelTarget(4, 8, ANALYSE);

    const target = rewriteTarget(revised, 4, 8, ANALYSE);

    expect(target.mark).toBe(next.targetMark);
    expect(Number.isFinite(target.mark)).toBe(true);
    expect(target.band).toBe(getBandForMark(next.targetMark, 8, ANALYSE));
  });

  it('falls back when the reported mark is not a finite number', () => {
    const revised = { text: 'A fuller answer.', mark: Number.NaN, keyChanges: [] } as Revised;

    expect(rewriteTarget(revised, 4, 8, ANALYSE).mark).toBe(
      getNextLevelTarget(4, 8, ANALYSE).targetMark
    );
  });

  it('handles a missing rewrite without throwing', () => {
    const next = getNextLevelTarget(4, 8, ANALYSE);

    expect(rewriteTarget(undefined, 4, 8, ANALYSE)).toEqual({
      mark: next.targetMark,
      band: getBandForMark(next.targetMark, 8, ANALYSE),
    });
  });
});

describe('rewriteSampleNote', () => {
  it('names the lift and lists what the marker changed', () => {
    const note = rewriteSampleNote({
      mark: 4,
      band: 3,
      totalMarks: 6,
      originalMark: 2,
      keyChanges: [' Named the mechanism ', '', 'Tied the example to its significance.'],
    });
    expect(note).toBe(
      "The student's own answer, lifted from 2/6 to 4/6 (Band 3) by the marker's edits. " +
        'What changed: Named the mechanism. Tied the example to its significance.'
    );
  });

  it('says only what the rewrite is worth when the marker gave no reasons', () => {
    expect(rewriteSampleNote({ mark: 5, band: 4, totalMarks: 8, originalMark: 3 })).toBe(
      "The student's own answer, lifted from 3/8 to 5/8 (Band 4) by the marker's edits."
    );
  });
});

/**
 * One band up: the first mark of the next band, however far above the student that
 * is, and one mark in the ceiling band, where there is no band above. A long question
 * used to be lifted one mark at a time when the next band was more than two marks
 * away, so a student could gain marks and stay in the band they had; the rewrite now
 * aims at the band.
 */
describe('getNextLevelTarget lifts to the next band', () => {
  it('goes to the first mark of the next band on a short question', () => {
    // 6 marks, Tier 4: 2/6 is Band 2, and Band 3 starts at 4/6.
    expect(getNextLevelTarget(2, 6, 4)).toEqual({ targetMark: 4, targetBand: 3 });
    // 12 marks, Tier 6: 7/12 is Band 3, and Band 4 starts at 8/12.
    expect(getNextLevelTarget(7, 12, 6)).toEqual({ targetMark: 8, targetBand: 4 });
  });

  it('goes to the first mark of the next band on a long question, however far that is', () => {
    // 20 marks, Tier 6: 7/20 is Band 3, and Band 4 starts at 11/20: four marks, one band.
    expect(getNextLevelTarget(7, 20, 6)).toEqual({ targetMark: 11, targetBand: 4 });
    // 9/20 at Tier 4: Band 3 starts at 11/20.
    expect(getNextLevelTarget(9, 20, 4)).toEqual({ targetMark: 11, targetBand: 3 });
    // 0/25 at Tier 6: Band 2 starts at 5/25.
    expect(getNextLevelTarget(0, 25, 6)).toEqual({ targetMark: 5, targetBand: 2 });
  });

  it('goes up one mark in the ceiling band, not straight to full marks', () => {
    expect(getNextLevelTarget(17, 20, 6).targetMark).toBe(18);
    expect(getNextLevelTarget(21, 25, 6).targetMark).toBe(22);
  });

  it('lands on the lowest mark of the band above, at any mark on any question', () => {
    for (const [total, tier] of [
      [3, 2],
      [6, 4],
      [8, 5],
      [10, 5],
      [12, 6],
      [15, 6],
      [20, 6],
      [25, 6],
    ]) {
      const ceiling = getBandForMark(total, total, tier);
      for (let mark = 0; mark < total; mark += 1) {
        const { targetMark, targetBand } = getNextLevelTarget(mark, total, tier);
        expect(targetMark).toBeGreaterThan(mark);
        expect(targetBand).toBe(getBandForMark(targetMark, total, tier));
        if (getBandForMark(mark, total, tier) < ceiling) {
          // Above the student's band, and the mark just below the target is still theirs.
          expect(targetBand).toBeGreaterThan(getBandForMark(mark, total, tier));
          expect(getBandForMark(targetMark - 1, total, tier)).toBe(
            getBandForMark(mark, total, tier)
          );
        }
      }
    }
  });

  it('leaves full marks where it is', () => {
    expect(getNextLevelTarget(20, 20, 6).targetMark).toBe(20);
  });
});

/**
 * A marking guide written in ranges (NESA's own shape): rows labelled by their top
 * mark's band, so a mark's band on the guide is not always the generic ladder's. The
 * target has to be read off the guide, or the rewrite is briefed to a band the report
 * does not show it reaching.
 */
describe('the next-level target follows the marking guide', () => {
  const GUIDE = [
    '5-6: Thorough analysis of the purpose.',
    '3-4: Some analysis.',
    '1-2: Limited statement.',
  ].join('\n');

  it('moves a student to the next band the guide shows, not one still in their own', () => {
    // On this guide 3 is Band 3 and 5 is Band 4. The generic ladder put 4 in Band 3, so a
    // 3/6 student was aimed at a rewrite that stayed in the band they already had.
    expect(nextLevelOnGuide(3, 6, 4, GUIDE)).toEqual({ targetMark: 5, targetBand: 4 });
    expect(nextLevelOnGuide(1, 6, 4, GUIDE)).toEqual({ targetMark: 3, targetBand: 3 });
  });

  it('takes the one-mark step where one mark crosses the guide band', () => {
    // 4 is still Band 3 on the guide and 5 is Band 4: one mark, not two.
    expect(nextLevelOnGuide(4, 6, 4, GUIDE)).toEqual({ targetMark: 5, targetBand: 4 });
    expect(nextLevelOnGuide(2, 6, 4, GUIDE)).toEqual({ targetMark: 3, targetBand: 3 });
  });

  it('names the band the guide gives the target mark, and climbs until the ceiling', () => {
    for (let mark = 0; mark < 6; mark++) {
      const { targetMark, targetBand } = nextLevelOnGuide(mark, 6, 4, GUIDE);
      expect(targetBand).toBe(bandOnGuide(targetMark, 6, 4, GUIDE));
      // Below the ceiling band the target is a band up; in the ceiling band there is none.
      if (bandOnGuide(mark, 6, 4, GUIDE) < bandOnGuide(6, 6, 4, GUIDE)) {
        expect(bandOnGuide(targetMark, 6, 4, GUIDE)).toBeGreaterThan(
          bandOnGuide(mark, 6, 4, GUIDE)
        );
      }
    }
  });

  it('is the generic target for an app rubric, whose rows are one per band', () => {
    // The app's own rubrics are built from `bandMarkRanges`, so the guide and the ladder agree.
    const ladder = Array.from({ length: 7 }, (_, m) => getBandForMark(m, 6, 4));
    for (let mark = 0; mark <= 6; mark++) {
      expect(nextLevelOnGuide(mark, 6, 4, undefined)).toEqual(getNextLevelTarget(mark, 6, 4));
      expect(ladder[mark]).toBe(bandOnGuide(mark, 6, 4, undefined));
    }
  });
});
