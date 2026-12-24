import { GoogleGenAI } from '@google/genai';
import {
  FIRST_WORDS_TIMEOUT_MS,
  PROVIDER_TIMEOUT_MS,
  type ProviderCallOptions,
} from './providerTimeout.js';

/**
 * Shared Gemini proxy logic, used by both the Vercel serverless function
 * (api/gemini.ts) and the Vite dev-server middleware (vite.config.ts).
 *
 * The API key normally lives ONLY on the server side — this module is
 * imported by the serverless function and the dev middleware, both of which
 * run in Node. The one exception is the direct-from-browser testing fallback
 * (services/aiDirect.ts), which runs these adapters client-side with an
 * admin's pasted runtime key when no proxy is deployed (static hosting).
 *
 * NOTE: this directory is prefixed with `_`, so Vercel does not treat it as
 * an API route — it is a plain shared library.
 */

export interface ProxyResult {
  status: number;
  body: unknown;
}

const timeoutError = (): Error & { status: number } =>
  Object.assign(
    new Error(
      'Server-side timeout: the AI model took too long to respond. This usually means the request is too complex for the current plan limits. Try using Gemini Flash, or upgrade your Vercel plan for longer function timeouts.'
    ),
    { status: 504 }
  );

/** The parts of a Gemini response this proxy sends on. */
interface GeminiAnswer {
  candidates?: unknown;
  usageMetadata?: unknown;
  promptFeedback?: unknown;
  text?: string;
}

/**
 * Streams the answer, passing on each piece, and returns it whole in the shape
 * `generateContent` gives. Pieces of the model's thinking are left out, as they are there.
 */
const streamAnswer = async (
  ai: GoogleGenAI,
  request: unknown,
  onText: (chunk: string) => void,
  signal: AbortSignal
): Promise<GeminiAnswer> => {
  const { config, ...rest } = request as { config?: object };
  const stream = await ai.models.generateContentStream({
    ...rest,
    config: { ...config, abortSignal: signal },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);

  let text = '';
  let role = 'model';
  let finishReason: unknown;
  let usageMetadata: unknown;
  let promptFeedback: unknown;
  let answered = false;
  for await (const chunk of stream) {
    const candidate = chunk.candidates?.[0];
    if (candidate) answered = true;
    if (candidate?.finishReason) finishReason = candidate.finishReason;
    if (candidate?.content?.role) role = candidate.content.role;
    if (chunk.usageMetadata) usageMetadata = chunk.usageMetadata;
    if (chunk.promptFeedback) promptFeedback = chunk.promptFeedback;
    // Read from the parts, not the SDK's `text` getter, which logs a warning for every piece
    // that also carries a thought signature.
    const piece = (candidate?.content?.parts ?? [])
      .map((part) => (part.thought ? '' : (part.text ?? '')))
      .join('');
    if (piece) {
      text += piece;
      onText(piece);
    }
  }
  // Every whole answer ends with a reason. Without one the connection dropped part-way, and
  // what arrived would only fail to parse in the browser.
  if (answered && !finishReason) {
    throw Object.assign(new Error('The AI model stopped before it finished its answer.'), {
      status: 502,
    });
  }
  return {
    // No candidate at all is a refused prompt, which the client reads as an empty answer.
    ...(answered
      ? {
          candidates: [
            { ...(finishReason ? { finishReason } : {}), content: { role, parts: [{ text }] } },
          ],
        }
      : {}),
    usageMetadata,
    promptFeedback,
    text,
  };
};

/**
 * Runs a single generateContent call against Gemini and returns a
 * JSON-serialisable result. Critically, `text` is a getter on the SDK's
 * response object and would be lost over JSON, so we read it explicitly
 * alongside the other fields the client consumes.
 */
export const runGeminiProxy = async (
  apiKey: string | undefined,
  request: unknown,
  { timeoutMs = PROVIDER_TIMEOUT_MS, onText }: ProviderCallOptions = {}
): Promise<ProxyResult> => {
  if (!apiKey) {
    return {
      status: 500,
      body: { error: 'Server is missing GEMINI_API_KEY configuration.' },
    };
  }

  if (!request || typeof request !== 'object') {
    return { status: 400, body: { error: 'Invalid request body.' } };
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const start = Date.now();
    // The timer handles are kept so they can be cleared once the call settles.
    // An uncleared timer keeps the Node event loop alive well after the
    // response has been sent — which in the Vite dev middleware means one
    // stray timer per request, and on the serverless side delays the freeze.
    const timers: ReturnType<typeof setTimeout>[] = [];
    const abort = new AbortController();
    const response = await new Promise<GeminiAnswer>((resolve, reject) => {
      const giveUp = () => {
        reject(timeoutError());
        abort.abort();
      };
      timers.push(setTimeout(giveUp, timeoutMs));
      if (!onText) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ai.models.generateContent(request as any).then(resolve, reject);
        return;
      }
      const firstWords = setTimeout(giveUp, Math.min(FIRST_WORDS_TIMEOUT_MS, timeoutMs));
      timers.push(firstWords);
      streamAnswer(
        ai,
        request,
        (chunk) => {
          clearTimeout(firstWords);
          onText(chunk);
        },
        abort.signal
      ).then(resolve, reject);
    }).finally(() => timers.forEach(clearTimeout));
    const elapsed = Date.now() - start;

    return {
      status: 200,
      body: {
        candidates: response.candidates,
        usageMetadata: response.usageMetadata,
        promptFeedback: response.promptFeedback,
        // `text` is a getter — read it so it survives JSON serialisation.
        text: response.text,
        __elapsedMs: elapsed,
      },
    };
  } catch (error: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const err = error as any;
    const rawStatus = err?.status ?? err?.response?.status;
    const status = typeof rawStatus === 'number' ? rawStatus : 500;
    const message = error instanceof Error ? error.message : 'AI request failed.';
    return { status, body: { error: message } };
  }
};
