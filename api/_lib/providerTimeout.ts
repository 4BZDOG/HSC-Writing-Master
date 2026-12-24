/**
 * Shared timeout for upstream AI provider calls.
 *
 * Vercel kills a serverless function at its maxDuration (60s, vercel.json)
 * and returns a non-JSON 504, which the client cannot read. Every provider
 * adapter therefore aborts its upstream fetch at PROVIDER_TIMEOUT_MS, a few
 * seconds inside that limit, and maps the abort to a JSON 504 the client's
 * existing error handling understands.
 */
export const PROVIDER_TIMEOUT_MS = 55_000;

/**
 * The limit for Gemini calls from api/gemini.ts, which has 120 seconds (vercel.json).
 *
 * A careful marking of a long answer can need more than 55 seconds. Cut off there, it was
 * thrown away and started again from nothing, so the student waited for two.
 */
export const LONG_PROVIDER_TIMEOUT_MS = 110_000;

/**
 * How long a streamed answer may take to write its first words. Past this the model is stuck
 * rather than thinking, so the call is given up early and the app moves to another model.
 */
export const FIRST_WORDS_TIMEOUT_MS = 70_000;

/** How a provider call is run, beyond the request itself. */
export interface ProviderCallOptions {
  /** Gemini only. The others keep PROVIDER_TIMEOUT_MS. */
  timeoutMs?: number;
  /**
   * Gemini only. Given, the answer is streamed, and each piece is passed here as it is
   * written. The result returned at the end is the same either way.
   */
  onText?: (chunk: string) => void;
}

export const PROVIDER_TIMEOUT_MESSAGE =
  'The AI provider took too long to respond. Please try again.';

/**
 * True when an error came from `AbortSignal.timeout()` (name `TimeoutError`)
 * or an abort (name `AbortError`). Checked by name rather than `instanceof`,
 * because the runtime's DOMException is not always an `Error` subclass.
 */
export const isProviderTimeout = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false;
  const { name } = error as { name: unknown };
  return name === 'TimeoutError' || name === 'AbortError';
};
