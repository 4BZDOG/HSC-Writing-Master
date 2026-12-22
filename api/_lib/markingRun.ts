/**
 * Which proxied AI calls count as a marking run.
 *
 * A marking run spends one of a free account's daily evaluations, is refused for a
 * locked course, and has its feedback cut back for the free tier (api/gemini.ts).
 * Until now it was decided by `isEvaluationRequest` alone: the `evaluation` tag, or
 * the marking response-schema fingerprint. That leaves one way round the paywall. A
 * caller who removes the tag AND the marking schema gets an unmetered, unredacted
 * marking from the model, as free text.
 *
 * This closes it by default-deny. Any call that is not positively identified as
 * something else is a marking run:
 *
 *   - anything the fingerprint or the `evaluation` tag identifies, as before;
 *   - a call tagged as a product feature that the plan gate already refuses to free
 *     accounts (answer upgrades, the content studio, outcome briefings). The feature
 *     gate handles those, so they need no metering of their own;
 *   - `promptEnrichment`, the helper the app runs by itself on a question
 *     (services/geminiService.ts). It is not a paid feature, and it runs for students
 *     who only read a question, so it must not spend their evaluations;
 *   - a handwriting transcription that carries page data. Transcribing a photo is
 *     not marking. A handwriting-tagged call WITHOUT pages is a text call and counts.
 *
 * Everything else, including an untagged call and one with a tag this server does not
 * know, is a marking run. That is the change: the untagged student call used to pass
 * unmetered.
 *
 * What remains open, and cannot be closed on the server alone: a tampered client
 * that tags a text marking with one of the exempt tags and also removes the marking
 * schema. It gets free text, not the structured marking the app reads, and it still
 * spends the daily AI allowance. Closing that fully needs the marking prompt built on
 * the server, which is a separate change.
 */
import { isEvaluationRequest } from './entitlements.js';
import { featureFromRequest } from './planPolicy.js';
import { HANDWRITING_FEATURE } from './handwriting.js';
import { handwritingPagesOf } from './requestGuard.js';

/** The tag the app puts on its own prompt-enrichment call. Not a paid feature. */
export const PROMPT_ENRICHMENT_FEATURE = 'promptEnrichment' as const;

/** True when this proxied call is a marking run. See the note above. */
export const isMarkingRun = (body: unknown): boolean => {
  if (isEvaluationRequest(body)) return true;

  const tag = (body as { __feature?: unknown } | null | undefined)?.__feature;
  if (tag === PROMPT_ENRICHMENT_FEATURE) return false;
  if (tag === HANDWRITING_FEATURE) {
    return handwritingPagesOf((body as { contents?: unknown }).contents) === 0;
  }
  if (typeof tag === 'string' && featureFromRequest(body) !== null) return false;

  return true;
};
