import { describe, it, expect } from 'vitest';
import {
  isEvaluationRequest,
  redactEvaluationResponse,
  redactPaidFeedback,
  LOCKED_FEEDBACK_PLACEHOLDER,
} from '../../api/_lib/entitlements';
import { anthropicToClientResponse } from '../../api/_lib/anthropic';
import { openRouterToClientResponse } from '../../api/_lib/openrouter';
import { groqToClientResponse } from '../../api/_lib/groq';
import { kimiToClientResponse } from '../../api/_lib/kimi';

/**
 * The content paywall has to hold on the SERVER. The UI blurs locked feedback,
 * but blurred text is still in the DOM — so the free tier's result is trimmed
 * before it leaves the proxy, and a marking request is recognised from its own
 * shape rather than from a client-supplied tag.
 */

const evaluationPayload = () => ({
  overallMark: 7,
  overallBand: 5,
  overallFeedback: 'A sound response with gaps in synthesis.',
  quickTip: 'Name the syllabus term before you apply it.',
  strengths: ['Clear thesis', 'Good use of evidence'],
  improvements: ['Sustain the judgement through the final paragraph'],
  criteria: [
    { criterion: 'Knowledge', mark: 3, maxMark: 4, feedback: 'Thorough but uneven.' },
    { criterion: 'Analysis', mark: 4, maxMark: 6, feedback: 'Describes where it should analyse.' },
  ],
  revisedAnswer: 'A full band 6 rewrite of the student answer…',
});

/** As api/_lib/generate.ts sends it: the answer in `candidates`, and again as `text`. */
const geminiResponse = (text: string) => ({
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
  usageMetadata: { totalTokenCount: 1234 },
  text,
});

/** Every phrase of the fixture that a free account has not paid for. */
const PAID_PHRASES = [
  'Thorough but uneven.',
  'Describes where it should analyse.',
  'Sustain the judgement through the final paragraph',
  'A full band 6 rewrite',
];

const expectNothingPaidIn = (response: unknown) => {
  const sent = JSON.stringify(response);
  for (const phrase of PAID_PHRASES) expect(sent).not.toContain(phrase);
};

const evaluationSchema = {
  type: 'object',
  properties: {
    overallMark: { type: 'integer' },
    overallBand: { type: 'integer' },
    criteria: { type: 'array' },
  },
  required: ['overallMark', 'overallBand', 'overallFeedback', 'criteria'],
};

describe('isEvaluationRequest', () => {
  it('recognises the client tag', () => {
    expect(isEvaluationRequest({ __feature: 'evaluation', contents: 'x' })).toBe(true);
  });

  it('recognises a marking request whose tag has been stripped', () => {
    // The whole point: a tampered client that drops __feature to dodge the
    // free-tier meter is still recognised by what it asks the model for.
    expect(isEvaluationRequest({ contents: 'x', config: { responseSchema: evaluationSchema } })).toBe(
      true
    );
  });

  it('recognises it from properties when `required` is absent', () => {
    expect(
      isEvaluationRequest({
        config: { responseSchema: { properties: evaluationSchema.properties } },
      })
    ).toBe(true);
  });

  it('leaves other AI calls alone', () => {
    expect(isEvaluationRequest({ contents: 'generate a question' })).toBe(false);
    expect(
      isEvaluationRequest({
        config: {
          responseSchema: {
            required: ['question', 'markingCriteria'],
            properties: { question: {}, markingCriteria: {} },
          },
        },
      })
    ).toBe(false);
  });

  it('tolerates junk bodies', () => {
    expect(isEvaluationRequest(null)).toBe(false);
    expect(isEvaluationRequest('nope')).toBe(false);
    expect(isEvaluationRequest({ config: { responseSchema: 'not an object' } })).toBe(false);
  });
});

describe('redactPaidFeedback', () => {
  it('withholds criterion feedback, the improvement path and the rewrite', () => {
    const redacted = redactPaidFeedback(evaluationPayload());
    expect(redacted.criteria?.every((c) => c.feedback === LOCKED_FEEDBACK_PLACEHOLDER)).toBe(true);
    expect(redacted.improvements).toEqual([LOCKED_FEEDBACK_PLACEHOLDER]);
    expect(redacted.revisedAnswer).toBe('');
  });

  it('withholds the rewrite in its structured form too', () => {
    // The evaluation request asks for a plain string, but only Gemini enforces
    // a response schema — the OpenRouter/Groq/Kimi adapters treat it as a hint,
    // and the client's Zod schema accepts either shape. A string-only check
    // handed a free user the whole band-6 rewrite whenever a provider chose the
    // object form, which is the answerUpgrades feature given away outright.
    const redacted = redactPaidFeedback({
      ...evaluationPayload(),
      revisedAnswer: {
        text: 'A full band 6 rewrite of the student answer…',
        mark: 9,
        band: 6,
        keyChanges: ['Sustained judgement', 'Named the syllabus term'],
      },
    });
    const rewrite = redacted.revisedAnswer as { text: string; keyChanges: string[]; band: number };
    expect(rewrite.text).toBe('');
    expect(rewrite.keyChanges).toEqual([]);
    // The shape survives — the client validates this payload, so deleting the
    // field would show an error instead of a paywall.
    expect(rewrite.band).toBe(6);
  });

  it('keeps the summary the free tier is promised, and every mark', () => {
    const original = evaluationPayload();
    const redacted = redactPaidFeedback(original);
    expect(redacted.overallMark).toBe(7);
    expect(redacted.overallBand).toBe(5);
    expect(redacted.overallFeedback).toBe(original.overallFeedback);
    expect(redacted.quickTip).toBe(original.quickTip);
    expect(redacted.strengths).toEqual(original.strengths);
    // Marks per criterion survive — the band breakdown chart and the stored
    // stats depend on them; only the prose is withheld.
    expect(redacted.criteria?.map((c) => c.mark)).toEqual([3, 4]);
    expect(redacted.criteria?.map((c) => c.criterion)).toEqual(['Knowledge', 'Analysis']);
  });

  it('preserves the shape the client validates against', () => {
    const redacted = redactPaidFeedback(evaluationPayload());
    // Deleting fields would fail the client's Zod schema and show an error
    // instead of a paywall.
    for (const key of ['overallMark', 'overallBand', 'overallFeedback', 'quickTip', 'criteria']) {
      expect(redacted).toHaveProperty(key);
    }
  });

  it('does not mutate the original payload', () => {
    const original = evaluationPayload();
    redactPaidFeedback(original);
    expect(original.criteria[0].feedback).toBe('Thorough but uneven.');
  });
});

describe('redactEvaluationResponse', () => {
  it('redacts the marking payload inside a provider response', () => {
    const response = geminiResponse(JSON.stringify(evaluationPayload()));
    const out = redactEvaluationResponse(response) as ReturnType<typeof geminiResponse>;
    const parsed = JSON.parse(out.candidates[0].content.parts[0].text);
    expect(parsed.criteria[0].feedback).toBe(LOCKED_FEEDBACK_PLACEHOLDER);
    expect(parsed.overallMark).toBe(7);
  });

  it('still redacts when the model wraps the JSON in code fences', () => {
    // The client's parser extracts JSON from surrounding prose, so a stricter
    // server would leak exactly when the model decided to add a fence.
    const fenced = '```json\n' + JSON.stringify(evaluationPayload()) + '\n```';
    const out = redactEvaluationResponse(geminiResponse(fenced)) as ReturnType<
      typeof geminiResponse
    >;
    const text = out.candidates[0].content.parts[0].text;
    expect(JSON.parse(text).overallMark).toBe(7);
    expect(text).toContain(LOCKED_FEEDBACK_PLACEHOLDER);
    expectNothingPaidIn(out);
  });

  it('redacts the copy the app reads, whichever provider answered', () => {
    // Every adapter carries the answer twice, and services/geminiService.ts reads the
    // top-level `text`. Redacting `candidates` alone sent the full feedback to every
    // free account while looking right in any test that only checked `candidates`.
    const answer = JSON.stringify(evaluationPayload());
    const responses: Record<string, unknown> = {
      gemini: geminiResponse(answer),
      anthropic: anthropicToClientResponse({ content: [{ type: 'text', text: answer }] }),
      openrouter: openRouterToClientResponse({ choices: [{ message: { content: answer } }] }),
      groq: groqToClientResponse({ choices: [{ message: { content: answer } }] }),
      kimi: kimiToClientResponse({ choices: [{ message: { content: answer } }] }),
    };
    for (const [provider, response] of Object.entries(responses)) {
      expect(JSON.stringify(response), provider).toContain('Thorough but uneven.');
      const out = redactEvaluationResponse(response) as { text: string };
      expect(JSON.parse(out.text).overallMark, provider).toBe(7);
      expect(JSON.parse(out.text).criteria[0].feedback, provider).toBe(LOCKED_FEEDBACK_PLACEHOLDER);
      expectNothingPaidIn(out);
    }
  });

  it('keeps no copy in the thinking, in token logs, or in an answer split across parts', () => {
    const answer = JSON.stringify(evaluationPayload());
    const out = redactEvaluationResponse({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            role: 'model',
            parts: [
              { text: 'Thorough but uneven. Describes where it should analyse.', thought: true },
              { text: answer.slice(0, 200) },
              { text: answer.slice(200) },
            ],
          },
          logprobsResult: { chosenCandidates: [{ token: 'Thorough but uneven.' }] },
        },
      ],
    }) as { candidates: { finishReason: string; content: { parts: { text: string }[] } }[] };

    expectNothingPaidIn(out);
    expect(out.candidates[0].finishReason).toBe('STOP');
    expect(JSON.parse(out.candidates[0].content.parts[0].text).overallMark).toBe(7);
  });

  it('keeps no prose around the marking, and looks past an earlier brace', () => {
    const answer = `A note {not json}.\n${JSON.stringify(evaluationPayload())}\nThorough but uneven.`;
    const out = redactEvaluationResponse(geminiResponse(answer)) as { text: string };
    expect(JSON.parse(out.text).overallMark).toBe(7);
    expectNothingPaidIn(out);
  });

  it('drops a criteria list or an improvement path that arrives in another shape', () => {
    const answer = JSON.stringify({
      ...evaluationPayload(),
      criteria: { Knowledge: 'Thorough but uneven.' },
      improvements: 'Sustain the judgement through the final paragraph',
    });
    const mixed = JSON.stringify({ ...evaluationPayload(), criteria: ['Thorough but uneven.'] });
    expectNothingPaidIn(redactEvaluationResponse(geminiResponse(answer)));
    expectNothingPaidIn(redactEvaluationResponse(geminiResponse(mixed)));
  });

  it('withholds an answer with no readable marking in it', () => {
    // Only a caller who has not paid for the whole marking gets here, and there is no
    // way to trim what cannot be read. The app says "could not be read, try again" for
    // an empty answer, as it already did for a garbled one.
    for (const answer of [
      'Here is some plain text with no JSON at all.',
      JSON.stringify(evaluationPayload()).slice(0, -20),
      JSON.stringify({ question: 'Analyse the causes.', marks: 8 }),
    ]) {
      const out = redactEvaluationResponse(geminiResponse(answer)) as ReturnType<
        typeof geminiResponse
      >;
      expect(out.text).toBe('');
      expect(out.candidates[0].content.parts[0].text).toBe('');
    }
  });

  it('preserves everything outside the redacted part', () => {
    const response = geminiResponse(JSON.stringify(evaluationPayload()));
    const out = redactEvaluationResponse(response) as typeof response;
    expect(out.usageMetadata).toEqual({ totalTokenCount: 1234 });
  });

  it('never throws on malformed bodies', () => {
    expect(() => redactEvaluationResponse(null)).not.toThrow();
    expect(() => redactEvaluationResponse('text')).not.toThrow();
    expect(() => redactEvaluationResponse({ candidates: 'nope' })).not.toThrow();
    expect(() => redactEvaluationResponse({ candidates: [{}] })).not.toThrow();
    expect(() => redactEvaluationResponse({ candidates: [{ content: { parts: [{}] } }] })).not.toThrow();
  });
});

describe('the rewrite is gated separately from the feedback detail', () => {
  /**
   * They sell two different things. The per-criterion prose and the improvement
   * path are the free tier's summary trade-off; the rewritten answer is the
   * `answerUpgrades` feature, and it is the input to the whole improvement
   * review. One switch used to govern both, so a deployment that opened
   * feedback to the free tier (FREE_TIER_FULL_FEEDBACK=true — supported, and
   * what a school pilot reaches for) also gave away the paid rewrite.
   */
  it('withholds the rewrite while leaving the feedback detail intact', () => {
    const redacted = redactPaidFeedback(evaluationPayload(), {
      feedbackDetail: false,
      rewrite: true,
    });

    expect(redacted.revisedAnswer).toBe('');
    expect((redacted.criteria as { feedback: string }[])[0].feedback).toBe('Thorough but uneven.');
    expect(redacted.improvements).toEqual([
      'Sustain the judgement through the final paragraph',
    ]);
  });

  it('withholds the feedback detail while leaving the rewrite intact', () => {
    // A paying subscriber whose deployment still meters marking by count.
    const redacted = redactPaidFeedback(evaluationPayload(), {
      feedbackDetail: true,
      rewrite: false,
    });

    expect(redacted.revisedAnswer).toBe('A full band 6 rewrite of the student answer…');
    expect((redacted.criteria as { feedback: string }[])[0].feedback).toBe(
      LOCKED_FEEDBACK_PLACEHOLDER
    );
  });

  it('withholds everything by default, so a caller that forgets cannot open the gate', () => {
    const redacted = redactPaidFeedback(evaluationPayload());

    expect(redacted.revisedAnswer).toBe('');
    expect((redacted.criteria as { feedback: string }[])[0].feedback).toBe(
      LOCKED_FEEDBACK_PLACEHOLDER
    );
  });

  it('carries the scope through the response walker', () => {
    const body = geminiResponse(JSON.stringify(evaluationPayload()));

    const walked = redactEvaluationResponse(body, { feedbackDetail: false, rewrite: true }) as {
      candidates: { content: { parts: { text: string }[] } }[];
    };
    const payload = JSON.parse(walked.candidates[0].content.parts[0].text);

    expect(payload.revisedAnswer).toBe('');
    expect(payload.criteria[0].feedback).toBe('Thorough but uneven.');
  });
});
