import { describe, expect, it } from 'vitest';
import { isMarkingRun, PROMPT_ENRICHMENT_FEATURE } from '../../api/_lib/markingRun';

/**
 * Which proxied AI calls spend a free evaluation, and so are held to the locked-course
 * check and the free-tier feedback cut (api/gemini.ts). Default-deny: only what is
 * positively identified as something else is exempt.
 */

const MARKING_SCHEMA = {
  type: 'object',
  properties: { overallMark: {}, overallBand: {}, criteria: {} },
  required: ['overallMark', 'overallBand', 'criteria'],
};

const pageContents = {
  parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }],
};

const textContents = { parts: [{ text: 'Explain the water cycle.' }] };

describe('isMarkingRun: marking calls', () => {
  it('counts a call tagged as an evaluation', () => {
    expect(isMarkingRun({ __feature: 'evaluation', contents: textContents })).toBe(true);
  });

  it('counts a call that asks for the marking response schema, even with the tag removed', () => {
    expect(
      isMarkingRun({ contents: textContents, config: { responseSchema: MARKING_SCHEMA } })
    ).toBe(true);
  });

  it('counts an untagged call with no recognised feature', () => {
    expect(isMarkingRun({ contents: textContents })).toBe(true);
  });

  it('counts a call tagged with a feature this server does not know', () => {
    expect(isMarkingRun({ __feature: 'somethingNew', contents: textContents })).toBe(true);
  });

  it('counts a handwriting-tagged call that carries no pages', () => {
    expect(isMarkingRun({ __feature: 'handwritingUpload', contents: textContents })).toBe(true);
  });
});

describe('isMarkingRun: calls that are not marking', () => {
  it('exempts the prompt-enrichment helper the app runs on its own', () => {
    expect(PROMPT_ENRICHMENT_FEATURE).toBe('promptEnrichment');
    expect(isMarkingRun({ __feature: PROMPT_ENRICHMENT_FEATURE, contents: textContents })).toBe(
      false
    );
  });

  it('exempts a transcription of uploaded pages', () => {
    expect(isMarkingRun({ __feature: 'handwritingUpload', contents: pageContents })).toBe(false);
  });

  it.each(['aiContentStudio', 'answerUpgrades', 'outcomeBriefing'])(
    'exempts %s, which the plan gate refuses to free accounts',
    (feature) => {
      expect(isMarkingRun({ __feature: feature, contents: textContents })).toBe(false);
    }
  );

  it('still counts a page-carrying handwriting call that also asks for the marking schema', () => {
    expect(
      isMarkingRun({
        __feature: 'handwritingUpload',
        contents: pageContents,
        config: { responseSchema: MARKING_SCHEMA },
      })
    ).toBe(true);
  });
});
