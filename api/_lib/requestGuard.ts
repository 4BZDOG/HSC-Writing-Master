/**
 * What one AI call may cost, decided on the server.
 *
 * The proxy meters calls by COUNT (consume_ai_quota, schema §11), and until this
 * existed it forwarded whatever the browser sent: any provider, any model string,
 * any prompt size and any output limit. A signed-in free account could therefore
 * send each of its daily calls to the most expensive model in the registry, with a
 * prompt of most of a megabyte and no output cap, and every one of them counted as
 * a single unit. Priced at Gemini 3.1 Pro's rate above 200k input tokens, that is
 * dollars a call, against a plan that pays nothing. See projectDocs/cost-model.md.
 *
 * Three limits, so a call's cost is bounded before it reaches a provider:
 *
 *   1. MODEL. Only the models the app itself offers (services/aiModels.ts,
 *      mirrored in ALLOWED_MODELS below and pinned by tests/unit/requestGuard
 *      .test.ts). A STAFF caller who brings their own key for that provider (the
 *      admin runtime-key modal) is paying, and is not held to the list. A
 *      non-staff caller's `__keyOverride` is discarded (see guardAiRequest).
 *   2. SIZE. The prompt and the output a STUDENT-sized call can ask for. The
 *      largest prompt the app builds for a student is a 20-mark marking run, at
 *      about 22,000 characters; the envelope is several times that. A request
 *      over it is allowed only for staff, whose syllabus imports and studio
 *      batches legitimately run larger, and the role is looked up only then.
 *   3. THINKING. A thinking budget above the most the app ever asks for (4,096,
 *      on marking) is lowered to it for a student-sized call.
 *
 * Pure apart from the role lookup the caller passes in, so the decision is tested
 * without a provider.
 */

import {
  countHandwritingPages,
  HANDWRITING_FEATURE,
  HANDWRITING_MAX_FILES,
  HANDWRITING_MAX_INLINE_CHARS,
  HANDWRITING_MAX_PAGES,
  HANDWRITING_MIME_TYPES,
} from './handwriting.js';

/** The provider and model pairs the app offers. Mirrors AI_MODELS. */
export const ALLOWED_MODELS: ReadonlyArray<readonly [provider: string, model: string]> = [
  ['gemini', 'gemini-3-flash-preview'],
  ['gemini', 'gemini-3.1-pro-preview'],
  ['gemini', 'gemini-3.8-flash'],
  ['gemini', 'gemini-4-hydrogen'],
  ['anthropic', 'claude-sonnet-4-6'],
  ['anthropic', 'claude-haiku-4-5'],
  ['anthropic', 'claude-sonnet-5'],
  ['anthropic', 'claude-opus-5'],
  ['groq', 'llama-3.3-70b-versatile'],
  ['groq', 'meta-llama/llama-4-scout-17b-16e-instruct'],
  ['groq', 'gemma2-9b-it'],
  ['kimi', 'kimi-k3'],
  ['openrouter', 'openrouter/free'],
  ['openrouter', 'moonshotai/kimi-k3'],
  ['openrouter', 'z-ai/glm-4.6'],
  ['openrouter', 'deepseek/deepseek-chat'],
  ['openrouter', 'qwen/qwen-2.5-72b-instruct'],
  ['openrouter', 'meta-llama/llama-3.3-70b-instruct'],
];

/** The prompt a student-sized call may send, in characters of its JSON. */
export const STUDENT_MAX_INPUT_CHARS = 80_000;
/** The output a student-sized call may ask for, thinking included. */
export const STUDENT_MAX_OUTPUT_TOKENS = 16_384;
/** The most thinking the app asks for (marking); a student-sized call is held to it. */
export const STUDENT_MAX_THINKING_BUDGET = 4_096;

/**
 * Inline file data (`inlineData` parts, a page photo or a PDF) is the one
 * request shape that carries bytes rather than text, so it gets its own rules.
 * It is refused for everything except the handwritten-answer transcription
 * (`__feature: 'handwritingUpload'`, see api/_lib/handwriting.ts), and even
 * there only for a student-sized Gemini call. Any of the app's Gemini models
 * may read the pages (they all take images and PDFs): the client asks for
 * HANDWRITING_MODEL, but its overload fallback can move a call to a sibling. Staff are not held to it.
 */
interface InlinePart {
  inlineData: Record<string, unknown>;
}

const isInlinePart = (part: unknown): part is InlinePart =>
  !!part && typeof part === 'object' && 'inlineData' in part;

/** The parts of `contents`, in both shapes: `{ parts }` or `[{ parts }, ...]`. */
const partsOf = (contents: unknown): unknown[] => {
  if (!contents || typeof contents !== 'object') return [];
  const groups: unknown[] = Array.isArray(contents) ? contents : [contents];
  return groups.flatMap((group) => {
    const parts = group && typeof group === 'object' ? (group as { parts?: unknown }).parts : null;
    return Array.isArray(parts) ? parts : [];
  });
};

const inlinePartsOf = (contents: unknown): InlinePart[] => partsOf(contents).filter(isInlinePart);

/**
 * Pages in a set of inline parts (an image is one, a PDF is its page count; see
 * api/_lib/handwriting.ts). A malformed field counts as empty rather than throwing:
 * the refusal path has already rejected anything malformed for non-staff, and
 * staff are charged by what the parts hold.
 */
const pagesOfParts = (parts: InlinePart[]): number =>
  countHandwritingPages(
    parts.map(({ inlineData }) => ({
      inlineData: {
        mimeType: typeof inlineData.mimeType === 'string' ? inlineData.mimeType : '',
        data: typeof inlineData.data === 'string' ? inlineData.data : '',
      },
    }))
  );

/**
 * The pages a handwritten-answer request carries, from its `contents`. The proxy
 * prices the call from this (api/gemini.ts), so it is computed on the server from
 * the bytes the request really holds, never from a figure the client sends.
 */
export const handwritingPagesOf = (contents: unknown): number =>
  pagesOfParts(inlinePartsOf(contents));

/**
 * A copy of `contents` with each inline part's bytes removed (its mime type is
 * kept). The text envelope is measured on this, so a page photo is not refused
 * for the size of its base64 the way a prompt would be.
 */
const withoutInlineData = (contents: unknown): unknown => {
  if (!contents || typeof contents !== 'object') return contents;
  const strip = (group: unknown): unknown => {
    if (!group || typeof group !== 'object') return group;
    const parts = (group as { parts?: unknown }).parts;
    if (!Array.isArray(parts)) return group;
    return {
      ...group,
      parts: parts.map((part) =>
        isInlinePart(part) ? { inlineData: { mimeType: part.inlineData?.mimeType ?? null } } : part
      ),
    };
  };
  return Array.isArray(contents) ? contents.map(strip) : strip(contents);
};

/**
 * Refusal for a non-staff request carrying inline data, or null when the data
 * is acceptable. Called only for non-staff callers.
 */
const inlineDataRefusal = (
  body: GuardRequest & Record<string, unknown>,
  provider: string,
  parts: InlinePart[],
  handwriting: boolean
): GuardVerdict | null => {
  if (!handwriting) {
    return parts.length > 0
      ? { ok: false, status: 400, error: 'Files can only be sent for a handwritten answer.' }
      : null;
  }
  if (provider !== 'gemini') {
    return {
      ok: false,
      status: 400,
      error: 'Handwritten answers can only be read by Gemini. Reload the page and try again.',
    };
  }
  if (parts.length > HANDWRITING_MAX_FILES) {
    return {
      ok: false,
      status: 400,
      error: `You can send up to ${HANDWRITING_MAX_FILES} pages at once.`,
    };
  }
  let totalChars = 0;
  for (const { inlineData } of parts) {
    const mimeType = inlineData.mimeType;
    if (
      typeof mimeType !== 'string' ||
      !(HANDWRITING_MIME_TYPES as readonly string[]).includes(mimeType)
    ) {
      return {
        ok: false,
        status: 400,
        error: 'That file type is not supported. Use a JPEG, PNG, WebP, HEIC or PDF file.',
      };
    }
    if (typeof inlineData.data !== 'string') {
      return { ok: false, status: 400, error: 'That file could not be read. Try again.' };
    }
    totalChars += inlineData.data.length;
  }
  if (totalChars > HANDWRITING_MAX_INLINE_CHARS) {
    return {
      ok: false,
      status: 413,
      error: 'Those pages are too large to send. Try fewer pages or a smaller photo.',
    };
  }
  // A PDF counts its pages, so the cap is on pages, not files (a 3-page PDF is
  // three pages). Checked after the size, so a huge payload is refused before any
  // of it is decoded to count.
  if (pagesOfParts(parts) > HANDWRITING_MAX_PAGES) {
    return {
      ok: false,
      status: 400,
      error: `You can send up to ${HANDWRITING_MAX_PAGES} pages at once. Split a longer answer into two uploads.`,
    };
  }
  return null;
};

export type GuardVerdict =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; error: string };

interface GuardRequest {
  provider?: unknown;
  model?: unknown;
  contents?: unknown;
  config?: {
    systemInstruction?: unknown;
    maxOutputTokens?: unknown;
    thinkingConfig?: { thinkingBudget?: unknown } & Record<string, unknown>;
  } & Record<string, unknown>;
  __keyOverride?: Record<string, unknown>;
  __feature?: unknown;
}

const isAllowedModel = (provider: string, model: unknown): boolean =>
  typeof model === 'string' && ALLOWED_MODELS.some(([p, m]) => p === provider && m === model);

/**
 * The Gemini model a free-tier MARKING runs on, when the deployment chooses one
 * (`FREE_TIER_MARKING_MODEL`, for example `gemini-3-flash-preview`), or null to
 * leave the request's own model. Off unless set. A marking on Gemini 3 Flash
 * costs about a quarter of one on Gemini 3.1 Pro (projectDocs/cost-model.md),
 * but it is a different marker, so the cost-model doc says how to check its
 * marks against the calibration samples before switching. A value that is not
 * one of the app's Gemini models is ignored, loudly.
 */
export const freeTierMarkingModel = (
  configured: string | undefined = process.env.FREE_TIER_MARKING_MODEL
): string | null => {
  const model = configured?.trim();
  if (!model) return null;
  if (!isAllowedModel('gemini', model)) {
    console.warn(
      `[requestGuard] FREE_TIER_MARKING_MODEL="${model}" is not one of the app's Gemini models; ignored.`
    );
    return null;
  }
  return model;
};

/**
 * The prompt's size: what the provider is sent, measured the same way for every
 * provider. Inline file data is left out (see withoutInlineData): its size is
 * capped on its own terms by the handwriting limits.
 */
export const promptChars = (body: GuardRequest): number =>
  JSON.stringify(withoutInlineData(body.contents ?? '')).length +
  JSON.stringify(body.config?.systemInstruction ?? '').length;

/**
 * Checks a proxy request and returns the body to forward, with a student-sized
 * call's limits applied. `isStaff` is asked only when its answer changes the
 * result: a request over a student's envelope, or a Gemini call with no output
 * limit of its own.
 */
export const guardAiRequest = async (
  raw: unknown,
  isStaff: () => Promise<boolean>
): Promise<GuardVerdict> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, status: 400, error: 'Invalid request body.' };
  }
  let body = raw as GuardRequest & Record<string, unknown>;

  // `__keyOverride` lifts every limit below for the caller's own key, so only
  // staff may send one. The override is an admin-only testing aid (the UI
  // offers it from the admin tools menu, services/runtimeKeys.ts), but the
  // request body is client-controlled and the UI gate proves nothing. A non-staff
  // caller's override is stripped here, on a copy, so the call is held to the
  // same model list and student limits as any other. The copy is what goes on to
  // runAiProxy (api/gemini.ts forwards this function's `body`), so the override
  // cannot survive by reaching it through the original object.
  if ('__keyOverride' in body) {
    if (!(await isStaff())) {
      const sanitised: GuardRequest & Record<string, unknown> = { ...body };
      delete sanitised.__keyOverride;
      body = sanitised;
    }
  }

  const provider = typeof body.provider === 'string' ? body.provider : 'gemini';
  const ownKey = !!body.__keyOverride?.[provider];

  if (!ownKey && !isAllowedModel(provider, body.model)) {
    return {
      ok: false,
      status: 400,
      error: 'That AI model is not offered by this app. Reload the page and try again.',
    };
  }

  // Inline data is checked for non-staff callers only. Asked only when there is
  // some to check, so a plain text call costs no lookup.
  const inlineParts = inlinePartsOf(body.contents);
  const handwriting = body.__feature === HANDWRITING_FEATURE;
  if ((inlineParts.length > 0 || handwriting) && !(await isStaff())) {
    const refusal = inlineDataRefusal(body, provider, inlineParts, handwriting);
    if (refusal) return refusal;
  }

  const requestedOutput =
    typeof body.config?.maxOutputTokens === 'number' ? body.config.maxOutputTokens : undefined;
  const requestedThinking =
    typeof body.config?.thinkingConfig?.thinkingBudget === 'number'
      ? body.config.thinkingConfig.thinkingBudget
      : undefined;
  const oversized =
    promptChars(body) > STUDENT_MAX_INPUT_CHARS ||
    (requestedOutput !== undefined && requestedOutput > STUDENT_MAX_OUTPUT_TOKENS) ||
    (requestedThinking !== undefined && requestedThinking > STUDENT_MAX_THINKING_BUDGET);

  // Staff are not held to a student's envelope: syllabus imports and studio
  // batches legitimately send and receive more. Asked only when it would change
  // the answer, so most calls cost no lookup.
  const needsRole = oversized || (provider === 'gemini' && requestedOutput === undefined);
  if (needsRole && (ownKey || (await isStaff()))) return { ok: true, body };

  if (oversized) {
    if (promptChars(body) > STUDENT_MAX_INPUT_CHARS) {
      return {
        ok: false,
        status: 413,
        error: 'That request is too large to send. Shorten the text and try again.',
      };
    }
  }

  // A student-sized call: the output ceiling is lowered when it asked for more,
  // and set for Gemini when it asked for none, because Gemini's own default runs
  // to tens of thousands of tokens. The other adapters default to 8,192 already
  // (api/_lib/anthropic.ts and its siblings), and some of their models have
  // contexts smaller than this ceiling, so an unset limit is left to them.
  const config = { ...(body.config ?? {}) };
  if (requestedOutput !== undefined || provider === 'gemini') {
    config.maxOutputTokens = Math.min(
      requestedOutput ?? STUDENT_MAX_OUTPUT_TOKENS,
      STUDENT_MAX_OUTPUT_TOKENS
    );
  }
  if (requestedThinking !== undefined) {
    config.thinkingConfig = {
      ...config.thinkingConfig,
      thinkingBudget: Math.min(requestedThinking, STUDENT_MAX_THINKING_BUDGET),
    };
  }
  return { ok: true, body: { ...body, config } };
};
