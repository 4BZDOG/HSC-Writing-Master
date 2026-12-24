import { describe, it, expect } from 'vitest';
import { createMarkingReader, createWordReader } from '../../api/_lib/answerProgress';

const marking = {
  overallMark: 5,
  overallBand: 4,
  overallFeedback: 'You name "supply" well, but {stop} there: say why.\nThen link it.',
  quickTip: 'Say why it matters.',
  strengths: ['Clear terms, used "in context"'],
  improvements: ['Explain the cause'],
  criteria: [
    { criterion: 'Content', mark: 3, maxMark: 4, feedback: 'Good', evidence: ['a, b', 'c}'] },
    { criterion: 'Link', mark: 2, maxMark: 4, feedback: 'Thin', evidence: [] },
  ],
};
const whole = JSON.stringify({
  ...marking,
  revisedAnswer: { text: 'One two three\nfour \\"five\\" six', keyChanges: ['Named the cause'] },
});

describe('reading a marking as it is written', () => {
  it('gives the marking the moment the improved answer begins, wherever the pieces are cut', () => {
    for (const size of [1, 3, 7, 50, whole.length]) {
      const reader = createMarkingReader();
      let early: string | null = null;
      let earlyAt = 0;
      for (let i = 0; i < whole.length; i += size) {
        reader.push(whole.slice(i, i + size));
        if (!early && (early = reader.marking())) earlyAt = i + size;
      }
      expect(JSON.parse(early!)).toEqual(marking);
      expect(earlyAt).toBeLessThan(whole.indexOf('"revisedAnswer"') + 16 + size);
    }
  });

  it('counts the criteria and the words of the improved answer, not its list of changes', () => {
    const reader = createMarkingReader();
    const cut = whole.indexOf('"Link"');
    reader.push(whole.slice(0, cut));
    expect(reader.progress()).toEqual({ criteria: 1, words: 0, rewriting: false });
    reader.push(whole.slice(cut, whole.indexOf('four')));
    expect(reader.progress()).toEqual({ criteria: 2, words: 3, rewriting: true });
    reader.push(whole.slice(whole.indexOf('four')));
    expect(reader.progress().words).toBe(6);
  });

  it('has no early marking when there is no improved answer, or it was written first', () => {
    const plain = createMarkingReader();
    plain.push(JSON.stringify(marking));
    expect(plain.marking()).toBeNull();
    expect(plain.progress()).toEqual({ criteria: 2, words: 0, rewriting: false });

    const backwards = createMarkingReader();
    backwards.push(JSON.stringify({ revisedAnswer: { text: 'x' }, ...marking }));
    expect(backwards.marking()).toBeNull();
  });

  it('is not fooled by the key’s name inside the feedback', () => {
    const reader = createMarkingReader();
    reader.push(
      JSON.stringify({ ...marking, overallFeedback: 'Look for "revisedAnswer": below' }).slice(
        0,
        -1
      )
    );
    expect(reader.marking()).toBeNull();
    expect(reader.progress().rewriting).toBe(false);
  });

  it('reads through a code fence', () => {
    const reader = createMarkingReader();
    reader.push('```json\n' + whole + '\n```');
    expect(JSON.parse(reader.marking()!)).toEqual(marking);
  });
});

describe('counting the words of any other answer', () => {
  const count = (text: string): number => {
    const reader = createWordReader();
    reader.push(text);
    return reader.progress().words;
  };

  it('counts prose and the values of JSON, without key names or punctuation', () => {
    expect(count('### What a marker looks for\n- Name the cause - then the effect')).toBe(11);
    expect(
      count(JSON.stringify({ answer: 'One two three.\nFour five', feedback: 'Six seven' }))
    ).toBe(7);
    expect(count(JSON.stringify(['market share', 'price skimming', 'loss leader']))).toBe(6);
  });

  it('never has a marking to give', () => {
    const reader = createWordReader();
    reader.push(whole);
    expect(reader.marking()).toBeNull();
  });
});
