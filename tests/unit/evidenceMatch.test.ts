import { describe, it, expect } from 'vitest';
import { mapEvidence, paragraphsOf } from '../../utils/evidenceMatch';

const answer =
  'Data visualisation helps people find patterns quickly.\n\n' +
  'For example, a line graph of “monthly sales” shows a seasonal trend that a table hides. ' +
  'This matters because managers   decide faster.';

describe('mapEvidence', () => {
  it('finds passages despite case, curly quotes, extra spaces and end punctuation', () => {
    const map = mapEvidence(answer, [
      { evidence: ['data visualisation helps people find patterns quickly.'] },
      { evidence: ['a line graph of "monthly sales" shows a seasonal trend'] },
      { evidence: ['This matters because managers decide faster'] },
    ]);
    expect(map.found).toEqual([1, 1, 1]);
    expect(map.paragraphs).toEqual([[1], [2], [2]]);
    expect(map.any).toBe(true);
    const marked = map.segments.filter((s) => s.criteria.length);
    // Highlights land on the student's own characters, curly quotes and all.
    expect(marked[1].text).toBe('a line graph of “monthly sales” shows a seasonal trend');
    expect(marked[2].text).toBe('This matters because managers   decide faster');
    // The segments rebuild the response exactly.
    expect(map.segments.map((s) => s.text).join('')).toBe(answer);
  });

  it('reports a passage that is not in the response, and a criterion with none, as not found', () => {
    const map = mapEvidence(answer, [
      { evidence: ['pie charts compare parts of a whole'] },
      { evidence: [] },
      {},
    ]);
    expect(map.found).toEqual([0, 0, 0]);
    expect(map.asked).toEqual([true, true, false]);
    expect(map.any).toBe(false);
  });

  it('lets two criteria share a passage', () => {
    const map = mapEvidence(answer, [
      { evidence: ['a line graph of “monthly sales” shows a seasonal trend that a table hides'] },
      { evidence: ['seasonal trend that a table hides'] },
    ]);
    const both = map.segments.find((s) => s.criteria.length === 2);
    expect(both?.text).toBe('seasonal trend that a table hides');
  });

  it('matches the longer part of a passage joined with an ellipsis', () => {
    const map = mapEvidence(answer, [
      { evidence: ['helps people … shows a seasonal trend that a table hides'] },
    ]);
    expect(map.found).toEqual([1]);
  });

  it('ignores passages too short to place with confidence', () => {
    expect(mapEvidence(answer, [{ evidence: ['a'] }]).found).toEqual([0]);
  });
});

describe('paragraphsOf', () => {
  it('numbers paragraphs and drops the blank lines between them', () => {
    const map = mapEvidence(answer, [{ evidence: ['shows a seasonal trend'] }]);
    const paras = paragraphsOf(answer, map);
    expect(paras.map((p) => p.number)).toEqual([1, 2]);
    expect(paras[0].segments.map((s) => s.text).join('')).toBe(
      'Data visualisation helps people find patterns quickly.'
    );
    expect(paras[1].segments.some((s) => s.criteria.length === 1)).toBe(true);
  });
});
