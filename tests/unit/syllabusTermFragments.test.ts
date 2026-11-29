import { describe, it, expect } from 'vitest';
import { missingSyllabusTerms } from '../../utils/syllabusTermGaps';

/**
 * Missing Terms proposes a phrase the dot point and the question share. In November 2026 a pass over the whole
 * shipped library found the rule offering fragments that would have gone onto students' term lists: a pronoun
 * phrase ("his army"), an evaluative adjective in front of the noun ("key concern", "higher quality"), a dangling
 * participle or adverb after it ("damage due", "skills required", "country studied"), and the front of a longer
 * name ("International Bill" of Rights). These hold the fix, and the real terms the fix must not cost.
 */
const gaps = (dotPoint: string, question: string): string[] =>
  missingSyllabusTerms(dotPoint, { question, keywords: [] });

describe('Missing Terms does not propose fragments', () => {
  it('drops a pronoun phrase', () => {
    expect(
      gaps('The role of Caesar and his army', 'Explain the role of Caesar and his army.')
    ).toEqual([]);
  });

  it('drops an evaluative word at the front', () => {
    // Before: "Key workplace legislation" and "key concern". The inner "workplace legislation" is not offered either,
    // because the question writes the longer phrase, and a fragment of a phrase the question uses whole never is.
    expect(
      gaps(
        'Key workplace legislation and its key concern',
        'Outline key workplace legislation and one key concern it addresses.'
      )
    ).toEqual([]);
  });

  it('drops a dangling participle or adverb at the end', () => {
    expect(
      gaps(
        'Skills required and damage due to the country studied',
        'Describe the skills required, the damage due to drought and the country studied.'
      )
    ).toEqual([]);
  });

  it('drops an observed fragment of a longer name', () => {
    expect(
      gaps(
        'The International Bill of Rights',
        'Explain the role of the International Bill of Rights.'
      )
    ).not.toContain('International Bill');
  });

  it('drops a dated case a question lets the student choose', () => {
    expect(
      gaps(
        'The role of United Nations peacekeeping in Yugoslavia 1991 OR Somalia 1993',
        'Evaluate the United Nations in ONE of: Yugoslavia 1991, Somalia 1993.'
      )
    ).toEqual(['United Nations']);
  });

  it('still proposes real terms that open with a word the rules watch for', () => {
    const terms = gaps(
      'National income, relative humidity and optimal temperature',
      'Explain how national income, relative humidity and optimal temperature are measured.'
    );
    expect(terms).toEqual(
      expect.arrayContaining(['National income', 'relative humidity', 'optimal temperature'])
    );
  });
});
