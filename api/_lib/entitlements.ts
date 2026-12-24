/**
 * Server-side entitlement helpers for the AI proxy.
 *
 * Two jobs, both of which exist because the client cannot be trusted with the
 * paywall:
 *
 *   1. `isEvaluationRequest` — decide whether a proxied call is a marking run,
 *      so it can be metered against the free tier's daily allowance.
 *   2. `redactPaidFeedback` — strip the parts of a marking result the free
 *      tier hasn't paid for, BEFORE the response leaves the server.
 *
 * The UI has its own copies of these rules (services/entitlements.ts), but the
 * UI only blurs; anything present in the response is readable in devtools.
 * These functions are where the gate is actually enforced.
 */

/**
 * Seat bounds for a school licence. Mirrors SCHOOL_SEAT_LIMITS in
 * services/entitlements.ts — that module can't be imported here (it reads
 * `import.meta.env`, which only exists under Vite), so the values are
 * duplicated and pinned together by tests/unit/entitlementConstants.test.ts.
 * The client copy also carries a `default` (the seat picker's starting value),
 * which is intentionally omitted here — only the min/max are enforced server-side.
 */
export const SCHOOL_SEAT_LIMITS = { min: 5, max: 1000 } as const;

/** The response-schema fields that only an evaluation request asks for. */
const EVALUATION_SCHEMA_MARKERS = ['overallMark', 'overallBand', 'criteria'];

interface SchemaLike {
  required?: unknown;
  properties?: Record<string, unknown>;
}

/**
 * True when this proxied call is a marking run.
 *
 * The client tags evaluations with `__feature: 'evaluation'`, but a tampered
 * client can simply omit the tag, so the tag alone would be a paywall with a
 * "please don't" sign on it. The fallback fingerprints the request's response
 * schema instead: an evaluation is the only call that asks for
 * overallMark + overallBand + criteria. Removing those to dodge the meter
 * changes what the model returns and breaks the caller's own parsing
 * (services/aiSchemas.ts requires exactly these fields), so evasion costs the
 * evader the feature they were trying to steal.
 */
export const isEvaluationRequest = (body: unknown): boolean => {
  if (!body || typeof body !== 'object') return false;

  const tagged = (body as { __feature?: unknown }).__feature;
  if (tagged === 'evaluation') return true;

  const schema = (body as { config?: { responseSchema?: SchemaLike } }).config?.responseSchema;
  if (!schema || typeof schema !== 'object') return false;

  const required = Array.isArray(schema.required) ? schema.required.map(String) : [];
  if (EVALUATION_SCHEMA_MARKERS.every((field) => required.includes(field))) return true;

  // `required` is optional in some provider dialects — fall back to the
  // declared properties, which carry the same fingerprint.
  const properties = schema.properties;
  if (properties && typeof properties === 'object') {
    return EVALUATION_SCHEMA_MARKERS.every((field) => field in properties);
  }
  return false;
};

/**
 * Placeholder left in place of feedback the caller hasn't paid for. It is saved with the
 * result, so it has to read true after an upgrade as well: see utils/withheldFeedback.ts,
 * which it must match (pinned by tests/unit/entitlementConstants.test.ts).
 */
export const LOCKED_FEEDBACK_PLACEHOLDER =
  'This detail was not included when this answer was marked.';

interface EvaluationPayload {
  overallMark?: unknown;
  overallBand?: unknown;
  criteria?: Array<Record<string, unknown>>;
  improvements?: unknown;
  revisedAnswer?: unknown;
  [key: string]: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Which paid parts of a marking result to withhold. */
export interface RedactionScope {
  /**
   * The per-criterion prose and the improvement path — the "detail" the free
   * tier trades for a summary (FREE_TIER_FEEDBACK_SUMMARY_ONLY).
   */
  feedbackDetail?: boolean;
  /**
   * The rewritten answer. A SEPARATE decision, because it is the
   * `answerUpgrades` feature in its own right rather than part of the feedback
   * detail. Tying the two together meant a deployment that opened feedback to
   * the free tier (FREE_TIER_FULL_FEEDBACK=true — a supported, documented
   * choice) also gave away the paid rewrite, which is now the input to the
   * whole improvement review.
   */
  rewrite?: boolean;
}

/**
 * Remove the paid parts of a marking result, keeping the free tier's promised
 * summary: the overall mark, the band, the overall verdict, the quick tip and
 * the strengths list.
 *
 * The SHAPE is preserved deliberately. The client validates this payload
 * against a Zod schema that requires these fields, so deleting them would fail
 * validation and show an error instead of a paywall. Marks and bands survive
 * untouched, so stats and the band average stay correct.
 *
 * Defaults to withholding everything, so a caller that forgets to say what it
 * means keeps the paywall on rather than opening it.
 */
export const redactPaidFeedback = (
  payload: EvaluationPayload,
  scope: RedactionScope = {}
): EvaluationPayload => {
  const { feedbackDetail = true, rewrite = true } = scope;
  const redacted: EvaluationPayload = { ...payload };

  if (feedbackDetail && 'criteria' in payload) {
    // A provider that ignores the response schema can send another shape here. It is
    // dropped rather than passed on, because there is no safe way to trim it.
    redacted.criteria = Array.isArray(payload.criteria)
      ? payload.criteria.filter(isRecord).map((criterion) => ({
          ...criterion,
          feedback: LOCKED_FEEDBACK_PLACEHOLDER,
          // The passages a criterion rests on, what it lacks and how to earn its next
          // mark are the same paid detail as its feedback, so they go with it. Only
          // fields that arrived are blanked, so the shape stays what was sent.
          ...('evidence' in criterion ? { evidence: [] } : {}),
          ...('missing' in criterion ? { missing: '' } : {}),
          ...('nextStep' in criterion ? { nextStep: '' } : {}),
        }))
      : [];
  }
  if (feedbackDetail && payload.improvements) {
    redacted.improvements = [LOCKED_FEEDBACK_PLACEHOLDER];
  }
  if (!rewrite) return redacted;
  // The rewritten answer is the `answerUpgrades` feature in its own right, so
  // it goes whichever shape it arrives in. The evaluation request asks for a
  // plain string and the client's Zod schema accepts either — but a provider
  // that treats the response schema as advisory (the OpenRouter/Groq/Kimi
  // adapters do not enforce it the way Gemini does) can return the structured
  // `{ text, keyChanges }` form, and a string-only check would hand a free user
  // the whole rewrite untouched.
  if (typeof payload.revisedAnswer === 'string' && payload.revisedAnswer) {
    redacted.revisedAnswer = '';
  } else if (
    payload.revisedAnswer &&
    typeof payload.revisedAnswer === 'object' &&
    !Array.isArray(payload.revisedAnswer)
  ) {
    // Keep the shape (the client validates it) and empty the paid content.
    redacted.revisedAnswer = { ...(payload.revisedAnswer as object), text: '', keyChanges: [] };
  }

  return redacted;
};

/**
 * Looks like the JSON body of a marking result (as opposed to any other AI output). The
 * mark alone decides it: the client accepts a result with no criteria list, so this must.
 */
const isEvaluationPayload = (value: unknown): value is EvaluationPayload =>
  isRecord(value) && 'overallMark' in value;

/**
 * The end of the balanced JSON object that opens at `start`, or -1 when it never closes.
 */
const balancedEnd = (text: string, start: number): number => {
  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (char === '\\') {
      escape = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
};

/** How many opening braces are tried, so a pathological answer cannot hold the request. */
const MAX_JSON_STARTS = 50;

/**
 * The marking result inside an answer, ignoring code fences and stray prose around it,
 * or null when there is none that can be read.
 *
 * The CLIENT's parser (`safeJsonParse` in services/aiCore.ts) also looks past prose, so
 * an earlier `{` that is not the marking must not end the search here either.
 */
const findEvaluationPayload = (text: string): EvaluationPayload | null => {
  let start = text.indexOf('{');
  for (let tries = 0; start !== -1 && tries < MAX_JSON_STARTS; tries++) {
    const end = balancedEnd(text, start);
    if (end !== -1) {
      try {
        const value: unknown = JSON.parse(text.slice(start, end));
        if (isEvaluationPayload(value)) return value;
      } catch {
        /* not JSON from here: try the next brace */
      }
    }
    start = text.indexOf('{', start + 1);
  }
  return null;
};

/**
 * What a caller who has not paid for all of a marking may be sent of one answer: the
 * trimmed marking and nothing else, or '' when no marking can be read out of it.
 *
 * Nothing around the marking is kept. The client only reads the JSON, and prose beside
 * it is a place for the withheld feedback to survive. An answer with no readable marking
 * is withheld whole for the same reason; the client already treats an empty answer as
 * "could not be read, try again", which is what it would have said of the garbled one.
 */
const redactAnswerText = (text: string, scope: RedactionScope): string => {
  const payload = findEvaluationPayload(text);
  return payload ? JSON.stringify(redactPaidFeedback(payload, scope)) : '';
};

interface AnswerPart {
  text?: unknown;
  thought?: unknown;
}

/** The answer a candidate's parts spell out, leaving out the model's thinking. */
const candidateText = (parts: AnswerPart[]): string =>
  parts
    .filter((part) => part && typeof part.text === 'string' && part.thought !== true)
    .map((part) => part.text as string)
    .join('');

/**
 * Redact a marking response for a caller who has not paid for all of it.
 *
 * Every provider adapter answers in the Gemini shape and carries the SAME answer twice:
 * in `candidates[].content.parts[].text`, and again in a top-level `text`, which is the
 * copy the app reads (services/geminiService.ts). Both are redacted. For a while only
 * the first was, so the full feedback still reached every free account.
 *
 * Each candidate is rebuilt from its redacted answer rather than patched, so nothing
 * else it might carry (thinking parts, token logs, an answer split across parts) can
 * hold a second copy. Call this only when something has to be withheld: a caller who is
 * entitled to the whole marking is sent the provider's response as it came.
 */
export const redactEvaluationResponse = (
  responseBody: unknown,
  scope: RedactionScope = {}
): unknown => {
  if (!responseBody || typeof responseBody !== 'object' || Array.isArray(responseBody)) {
    return responseBody;
  }

  const body = responseBody as {
    text?: unknown;
    candidates?: Array<{ finishReason?: unknown; content?: { role?: unknown; parts?: unknown } }>;
  };
  const redacted: Record<string, unknown> = { ...body };

  if (typeof body.text === 'string') redacted.text = redactAnswerText(body.text, scope);
  else delete redacted.text;

  if (Array.isArray(body.candidates)) {
    redacted.candidates = body.candidates.map((candidate) => {
      const parts = candidate?.content?.parts;
      const text = Array.isArray(parts) ? candidateText(parts as AnswerPart[]) : '';
      return {
        ...(candidate?.finishReason !== undefined ? { finishReason: candidate.finishReason } : {}),
        content: {
          ...(candidate?.content?.role !== undefined ? { role: candidate.content.role } : {}),
          parts: [{ text: redactAnswerText(text, scope) }],
        },
      };
    });
  } else {
    delete redacted.candidates;
  }

  return redacted;
};
