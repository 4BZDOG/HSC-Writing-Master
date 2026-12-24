import { z } from 'zod';

/**
 * Zod schemas that validate the *shape* of AI responses after JSON parsing.
 *
 * `safeJsonParse` only guarantees the text was valid JSON — not that it has
 * the fields the app depends on. Without this, a malformed model response
 * (missing `overallMark`, wrong types, etc.) flows through as a corrupt
 * result. These schemas catch that and turn it into a clear, surfaced error.
 *
 * The schemas are intentionally forgiving about harmless quirks (numbers
 * arriving as strings, optional prose fields) but strict about the fields the
 * downstream code actually reads.
 */

// Accepts numbers or numeric strings, but rejects missing / non-numeric values.
const finiteNumber = z.coerce.number().refine((n) => Number.isFinite(n), {
  message: 'expected a finite number',
});

export const EvaluationResponseSchema = z
  .object({
    overallMark: finiteNumber,
    overallBand: finiteNumber,
    overallFeedback: z.string().default(''),
    quickTip: z.string().optional(),
    strengths: z.array(z.string()).default([]),
    improvements: z.array(z.string()).default([]),
    criteria: z
      .array(
        z
          .object({
            criterion: z.string().default(''),
            mark: finiteNumber,
            maxMark: finiteNumber,
            feedback: z.string().default(''),
            // Optional: results marked before these were asked for have none,
            // and a provider that ignores the schema may leave them out.
            evidence: z.array(z.string()).optional().catch(undefined),
            missing: z.string().optional().catch(undefined),
            nextStep: z.string().optional().catch(undefined),
          })
          .passthrough()
      )
      .default([]),
    // Optional: the model omits this when the answer already scores full marks.
    // Accepts the plain-string form or the structured object the UI also supports.
    revisedAnswer: z
      .union([
        z.string(),
        z
          .object({
            text: z.string(),
            mark: finiteNumber.optional(),
            band: finiteNumber.optional(),
            keyChanges: z.array(z.string()).default([]),
          })
          .passthrough(),
      ])
      .optional(),
  })
  .passthrough();

/**
 * The standalone "Regenerate" rewrite: the improved answer and what changed in
 * it. `keyChanges` defaults to empty so a model that drops the list still yields
 * a usable rewrite; the caller tidies the lines itself.
 */
export const ImprovedAnswerResponseSchema = z
  .object({
    text: z.string(),
    keyChanges: z.array(z.string()).default([]),
  })
  .passthrough();

/**
 * A handwritten answer read off photos or a PDF (`handwritingUpload`). `text`
 * is the transcription, verbatim; `illegibleCount` is how many `[illegible]`
 * marks it carries, so the student is told how many to check; `notes` are the
 * model's remarks about the pages (blank page, a page cut off). Lenient on the
 * counts and the notes, because a missing list should not lose the words.
 */
export const HandwritingTranscriptionSchema = z
  .object({
    text: z.string(),
    illegibleCount: z.number().int().min(0).catch(0),
    notes: z.array(z.string()).default([]),
  })
  .passthrough();

export const GeneratedPromptResponseSchema = z
  .object({
    question: z.string().min(1),
    verb: z.string().min(1),
    scenario: z.string().default(''),
    // The request constrains this to a STRING; downstream (dataManager
    // PromptSchema) normalises it further.
    markingCriteria: z.string().default(''),
    keywords: z.array(z.string()).default([]),
    linkedOutcomes: z.array(z.string()).default([]),
  })
  .passthrough();

export const SampleAnswerResponseSchema = z
  .object({
    answer: z.string().min(1),
    feedback: z.string().default(''),
  })
  .passthrough();

/** Only the parts a repair asked for come back, so every field may be missing. */
export const QuestionRepairResponseSchema = z
  .object({
    question: z.string().optional().catch(undefined),
    scenario: z.string().optional().catch(undefined),
    markingCriteria: z.string().optional().catch(undefined),
    keywords: z
      .array(z.string())
      .catch(() => [])
      .default([]),
    linkedOutcomes: z
      .array(z.string())
      .catch(() => [])
      .default([]),
    reasons: z
      .array(z.string())
      .catch(() => [])
      .default([]),
  })
  .passthrough();

export const QualityCheckResponseSchema = z
  .object({
    // An unexpected status downgrades to WARN rather than failing the check —
    // the teacher still sees the summary and can judge for themselves.
    status: z
      .enum(['PASS', 'WARN', 'FAIL'])
      .catch(() => 'WARN' as const)
      .default('WARN'),
    score: finiteNumber
      .transform((n) => Math.max(0, Math.min(100, n)))
      .catch(() => 0)
      .default(0),
    summary: z.string().catch('').default(''),
    issues: z
      .array(
        z.object({
          severity: z.enum(['critical', 'warning', 'info']).catch(() => 'info' as const),
          message: z.string().default(''),
          suggestion: z.string().default(''),
        })
      )
      .catch(() => [])
      .default([]),
    refinedContent: z.string().optional().catch(undefined),
  })
  .passthrough();

/**
 * Validates `data` against `schema`, returning the typed/coerced result.
 * On failure it logs the full issue list and throws a clear, user-facing
 * error naming the offending field — callers let this propagate so the UI
 * shows a "try again" message instead of rendering a corrupt result.
 */
export function validateAiResponse<T>(schema: z.ZodType<T>, data: unknown, context: string): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const path = firstIssue?.path?.join('.') || '(root)';
    console.error(`[AI Validation] Invalid ${context} response:`, result.error.issues);
    throw new Error(
      `The AI returned an unexpected ${context} response (problem at "${path}": ${
        firstIssue?.message ?? 'invalid'
      }). Please try again.`
    );
  }
  return result.data;
}
