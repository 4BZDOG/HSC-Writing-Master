import type { GenerateContentResponse } from './aiResponseTypes';
import { safeSetItem, safeGetItem, STORAGE_KEYS } from '../utils/storageUtils';
import { isSupabaseConfigured } from './supabaseConfig';
import { getSupabase } from './supabaseClient';
import { getRuntimeKeyOverride } from './runtimeKeys';
import { observeQuota, notifyAiNotice } from './quotaNotifier';
import { markModelQuotaDead, getGeminiFreeTierFallback, getOverloadFallback } from './aiConfig';
import { getModelByProviderModel } from './aiModels';
import { recordWait } from '../utils/aiTimings';
import { isProgressStream, PROGRESS_STREAM_TYPE, readProgressStream } from './aiStream';
import type { EvaluationResult } from '../types';

// All Gemini calls go through a server-side proxy so the API key never
// reaches the browser bundle. See api/gemini.ts and api/_lib/generate.ts.
// VITE_API_BASE_URL points the client at a proxy on ANOTHER origin (e.g. a
// static GitHub Pages frontend calling a Vercel-hosted API) — the server must
// then allow that frontend's origin via its ALLOWED_ORIGIN env var. Unset, the
// path stays same-origin and behaviour is unchanged.
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const GEMINI_PROXY_ENDPOINT = `${API_BASE_URL}/api/gemini`;

// Static hosting is DECLARED by the build, not inferred from other variables.
//
// This used to read `!import.meta.env.DEV && !API_BASE_URL` — "a production build
// with no API host must be a static host". That is wrong for the most important
// case: on Vercel the proxy is same-origin, so VITE_API_BASE_URL is correctly
// left unset (DEPLOYMENT.md says so), and the inference concluded "static". Every
// AI call — marking, question generation, sample answers — then short-circuited
// to ProxyUnavailableError without ever trying `/api/gemini`, which was sitting
// right there. VITE_API_BASE_URL means "the proxy is on ANOTHER origin"; it never
// meant "a proxy exists".
//
// So the default is now "a proxy is reachable", and the one deployment where that
// is false says so: .github/workflows/deploy-pages.yml sets this when no
// API_BASE_URL is configured.
//
// Getting the flag wrong is not fatal either way — it only decides whether we
// skip a doomed round-trip. A build that wrongly claims a proxy still lands in
// the identical 404/405 branch below, which raises the same ProxyUnavailableError
// and offers the same direct-key fallback.
const IS_STATIC_HOSTING = import.meta.env.VITE_STATIC_HOSTING === 'true';

/** Whether this deployment has a reachable AI proxy. UI can read this to show
 *  an "AI not connected" banner without waiting for the first call to fail. */
export const isProxyConfigured = (): boolean => !IS_STATIC_HOSTING;

// --- Constants ---
export const ERROR_THRESHOLD = 15;
const TIME_WINDOW_MS = 60 * 1000;
const COOLDOWN_MS = 2 * 60 * 1000;
// Longer than the server's own limit (110 seconds for the AI, 120 in all), so the server's
// answer is the one that arrives, even when that answer is that the AI took too long.
const API_TIMEOUT = 125000;
const MAX_RETRIES = 3;
const MAX_TIMEOUT_RETRIES = 1;
const BASE_DELAY = 1000;
// The same marking submit, retried while its first request is still running on the
// server, is answered 409 `marking_in_progress` (api/gemini.ts, schema §36). Waiting
// costs nothing; a new request would be charged again, so keep asking the same way.
// 150s of polling outlasts the server's own limit (120s), so the outcome is always seen.
const MARKING_IN_PROGRESS_POLL_MS = 3000;
const MARKING_IN_PROGRESS_MAX_POLLS = 50;

// --- Evaluation progress events ---
// Lightweight pub/sub so the progress bar can show what's actually happening
// (retrying, falling back, elapsed time) instead of fake micro-logs.
export type EvalProgressPhase =
  | 'started'
  | 'sending'
  | 'waiting'
  /** The server has it and the model is thinking. The rest of the streamed stages follow. */
  | 'thinking'
  | 'writing'
  | 'rewriting'
  | 'retrying'
  | 'fallback'
  | 'parsing'
  | 'done'
  | 'error';

export interface EvalProgressEvent {
  phase: EvalProgressPhase;
  message: string;
  attempt?: number;
  maxAttempts?: number;
  elapsedMs?: number;
  /** With `writing`: the criteria marked so far. */
  criteria?: number;
  /** With `rewriting`: the words written so far of the improved answer. */
  words?: number;
  /** With `started`: this marking will also write an improved answer. */
  withRewrite?: boolean;
  /** The finished marking, while its improved answer is still being written. */
  marking?: EvaluationResult;
}

type EvalProgressListener = (event: EvalProgressEvent) => void;

/** One wait so far: its last event, with what earlier events of the same wait said. */
export interface AiProgress extends EvalProgressEvent {
  startedAt?: number;
}

export interface ProgressChannel {
  emit: (event: EvalProgressEvent) => void;
  /**
   * Begins a wait and returns what reports on it. Once a later wait of the same kind begins,
   * the earlier one goes quiet, so two calls never take turns on one card.
   */
  begin: (event?: Pick<EvalProgressEvent, 'withRewrite'>) => (event: EvalProgressEvent) => void;
  subscribe: (listener: EvalProgressListener) => () => void;
  /**
   * Where the wait is now. A card is drawn after the wait has begun, and drawn again when a
   * student comes back to the question, so it reads this rather than wait for the next event.
   */
  latest: () => AiProgress;
}

const createProgressChannel = (): ProgressChannel => {
  const listeners = new Set<EvalProgressListener>();
  let latest: AiProgress = { phase: 'started', message: '' };
  let waits = 0;
  const emit = (event: EvalProgressEvent): void => {
    if (event.phase === 'started') latest = { ...event, startedAt: Date.now() };
    else {
      const { startedAt, withRewrite, marking } = latest;
      latest = { startedAt, withRewrite, marking, ...event };
    }
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        /* listener errors must not break the call */
      }
    }
  };
  return {
    emit,
    begin: (event) => {
      const wait = ++waits;
      emit({ phase: 'started', message: '', ...event });
      return (next) => {
        if (wait === waits) emit(next);
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    latest: () => latest,
  };
};

/**
 * The AI work someone waits for on screen, by name. A call made with one of these names has its
 * progress followed (`progressOf`) and its time remembered (utils/aiTimings.ts), so the card
 * for that wait can say what is happening. A call with no name is silent: background work must
 * never move the card of something a student is watching.
 */
export type AiWait =
  | 'marking'
  | 'improve'
  | 'question'
  | 'refine'
  | 'sampleAnswer'
  | 'sampleRevision'
  | 'quality'
  | 'scenario'
  | 'keywords'
  | 'rubric'
  | 'dotPoints'
  | 'syllabus'
  | 'topics'
  | 'outcomes'
  | 'briefing'
  | 'handwriting';

const channels = new Map<AiWait, ProgressChannel>();

/** The progress of one kind of wait. */
export const progressOf = (wait: AiWait): ProgressChannel => {
  let channel = channels.get(wait);
  if (!channel) channels.set(wait, (channel = createProgressChannel()));
  return channel;
};

export const subscribeEvalProgress = progressOf('marking').subscribe;
export const emitEvalProgress = progressOf('marking').emit;

// --- Custom Errors ---
export class ApiKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiKeyError';
  }
}

/**
 * The free tier's daily evaluation allowance is spent (proxy returned 402).
 * Distinct from QuotaExceededError: nothing is wrong with the AI budget and
 * retrying can never help — the answer is "upgrade", so the UI opens the
 * upgrade prompt rather than showing an error.
 */
export class EvaluationLimitError extends Error {
  used: number;
  limit: number;
  constructor(message: string, used = 0, limit = 0) {
    super(message);
    this.name = 'EvaluationLimitError';
    this.used = used;
    this.limit = limit;
  }
}

/**
 * The proxy refused a call because the caller's PLAN doesn't include the
 * feature (402 with a `feature` key). Distinct from EvaluationLimitError,
 * which is about a count running out rather than a feature never being
 * included — the two want different upgrade prompts, and conflating them told
 * a student who tried an answer upgrade that they were out of evaluations.
 */
export class FeatureLockedError extends Error {
  feature: string;
  requiredPlan: string;
  constructor(message: string, feature: string, requiredPlan = 'plus') {
    super(message);
    this.name = 'FeatureLockedError';
    this.feature = feature;
    this.requiredPlan = requiredPlan;
  }
}

/**
 * The proxy refused a marking because the course is locked for this caller (402
 * with code `course_locked`, see projectDocs/course-unlocks.md). Distinct from
 * FeatureLockedError and EvaluationLimitError: the answer is to buy this course,
 * so the UI opens the unlock prompt for `courseId`.
 */
export class CourseLockedError extends Error {
  courseId: string;
  constructor(message: string, courseId: string) {
    super(message);
    this.name = 'CourseLockedError';
    this.courseId = courseId;
  }
}

export class QuotaExceededError extends Error {
  /**
   * True when the provider reported the model has literally ZERO quota on the
   * caller's key (Gemini free tier returns `limit: 0` for Pro models) — a
   * permanent condition for this key, as opposed to a transient rate limit.
   */
  zeroFreeTierQuota: boolean;
  constructor(message: string, zeroFreeTierQuota = false) {
    super(message);
    this.name = 'QuotaExceededError';
    this.zeroFreeTierQuota = zeroFreeTierQuota;
  }
}

/**
 * The selected model exhausted its retries because the provider itself is
 * unavailable right now (503/"high demand") or would not respond in time —
 * not because the request or the caller's quota is bad. Distinct from a plain
 * exhausted-retries Error so `generateContentWithRetry` can reroute the
 * request to a sibling model (see `aiConfig.getOverloadFallback`) instead of
 * failing the whole call.
 */
export class ModelOverloadedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelOverloadedError';
  }
}

/**
 * Detects Gemini's "this model has no free-tier quota at all" 429 signature:
 * the body lists free_tier quota metrics with `limit: 0`. Distinct from an
 * ordinary rate limit, where the limits are non-zero and waiting helps.
 */
const isFreeTierZeroQuota = (msg: string): boolean =>
  /free_tier/i.test(msg) && /limit:\s*0\b/.test(msg);

/**
 * Providers often surface their entire JSON error body as the message string.
 * Unwraps `{ error: { message } }` / `{ message }` when present so the user
 * sees the human sentence, not the raw dump. Returns the input otherwise.
 */
const unwrapProviderMessage = (raw: string): string => {
  const jsonStart = raw.indexOf('{');
  if (jsonStart === -1) return raw;
  try {
    const parsed = JSON.parse(raw.slice(jsonStart));
    const inner = parsed?.error?.message ?? parsed?.message;
    if (typeof inner === 'string' && inner) return inner;
  } catch {
    /* not JSON — keep the original text */
  }
  return raw;
};

/**
 * Turns a provider 429 body (often a full JSON error dump) into one readable
 * sentence plus a concrete retry hint. Never shows raw JSON to the user.
 */
export const humaniseRateLimitMessage = (raw: string): string => {
  const msg = unwrapProviderMessage(raw);
  const retryMatch = msg.match(/retry in (\d+(?:\.\d+)?)\s*s/i);
  const retryHint = retryMatch
    ? ` Try again in about ${Math.ceil(parseFloat(retryMatch[1]))} seconds.`
    : ' Please wait a moment and try again.';
  // First line only, capped — quota bodies run to paragraphs of metric names.
  const firstLine = (msg.split('\n')[0] || '').trim().slice(0, 200);
  const base = firstLine || 'The AI provider is temporarily rate-limiting requests.';
  return `${base}${base.endsWith('.') ? '' : '.'}${retryHint}`;
};

/**
 * Nothing is deployed at the proxy path — a static file host (e.g. GitHub
 * Pages) answered the POST instead of the serverless function. Permanent for
 * the deployment, so never retried and never trips the circuit breaker.
 * Thrown only when no runtime keys are set; with keys, aiCore falls back to
 * calling the provider directly from the browser (services/aiDirect.ts).
 */
export class ProxyUnavailableError extends Error {
  public status: number;
  constructor(status: number) {
    super(
      'AI is not connected on this deployment: nothing answered at ' +
        `${GEMINI_PROXY_ENDPOINT} (HTTP ${status}). Static hosting such as GitHub Pages ` +
        'cannot run the AI proxy — link an API host (set the API_BASE_URL repository ' +
        'variable to the Vercel API origin; see DEPLOYMENT.md), or for temporary testing ' +
        'an admin can paste a provider key in the Runtime AI Keys panel, which calls the ' +
        'provider directly from this browser.'
    );
    this.name = 'ProxyUnavailableError';
    this.status = status;
  }
}

// --- API Guard (Circuit Breaker) ---
interface ErrorRecord {
  timestamp: number;
}

export type ApiState = 'HEALTHY' | 'DEGRADED' | 'BLOCKED';

export interface ApiStatus {
  state: ApiState;
  errorCount: number;
  isBlocked: boolean;
  blockedUntil: number;
  blockReason?: string | null;
}
type ApiGuardListener = (status: ApiStatus) => void;

export class ApiGuard {
  private errors: ErrorRecord[] = [];
  private status: ApiStatus = {
    state: 'HEALTHY',
    errorCount: 0,
    isBlocked: false,
    blockedUntil: 0,
    blockReason: null,
  };
  private listeners: ApiGuardListener[] = [];
  private unblockTimeout: number | null = null;

  constructor() {
    this.restorePersistedBlock();
  }

  // Restore an in-progress cooldown across reloads so we don't immediately
  // thrash the API with requests that are still rate-limited.
  private restorePersistedBlock() {
    const persisted = safeGetItem<{ blockedUntil: number; blockReason: string | null } | null>(
      STORAGE_KEYS.API_GUARD,
      null
    );

    if (persisted && Date.now() < persisted.blockedUntil) {
      this.status = {
        ...this.status,
        state: 'BLOCKED',
        isBlocked: true,
        blockedUntil: persisted.blockedUntil,
        blockReason: persisted.blockReason,
      };

      const remaining = persisted.blockedUntil - Date.now();
      this.unblockTimeout = window.setTimeout(() => {
        this.reset();
      }, remaining + 500);
    } else if (persisted) {
      // Stale cooldown — clear it.
      safeSetItem(STORAGE_KEYS.API_GUARD, null);
    }
  }

  public subscribe(listener: ApiGuardListener): () => void {
    this.listeners.push(listener);
    listener(this.status);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  public getStatus(): ApiStatus {
    return { ...this.status };
  }

  private notifyListeners() {
    for (const listener of this.listeners) {
      listener(this.status);
    }
  }

  private updateStatus(updates: Partial<ApiStatus>) {
    this.status = { ...this.status, ...updates };
    this.notifyListeners();
  }

  public recordError(error?: any) {
    const now = Date.now();
    if (this.status.isBlocked) return;

    const errorMsg = error instanceof Error ? error.message : String(error);
    const status = (error as any)?.status;

    // Fatal Client Errors do NOT trip the circuit breaker
    const isFatalClientError =
      errorMsg.includes('API key not valid') ||
      errorMsg.includes('INVALID_ARGUMENT') ||
      status === 400 ||
      status === 401 ||
      status === 403 ||
      status === 404 ||
      status === 405;

    if (isFatalClientError) {
      console.warn('[ApiGuard] Non-circuit-breaking error occurred:', errorMsg);
      return;
    }

    this.errors.push({ timestamp: now });
    this.cleanupOldErrors();

    const errorCount = this.errors.length;
    let blockReason = null;

    if (
      status === 429 ||
      errorMsg.includes('429') ||
      new RegExp('resource_exhausted|quota', 'i').test(errorMsg)
    ) {
      blockReason = 'API Quota Exceeded. Pausing requests to reset limits.';
    }

    this.updateStatus({ errorCount });

    if (errorCount >= ERROR_THRESHOLD) {
      const blockedUntil = now + COOLDOWN_MS;
      this.errors = [];
      this.updateStatus({
        state: 'BLOCKED',
        isBlocked: true,
        blockedUntil: blockedUntil,
        blockReason: blockReason || 'Too many system errors. Pausing API calls.',
      });

      // Persist the cooldown so a page reload keeps respecting it.
      safeSetItem(STORAGE_KEYS.API_GUARD, {
        blockedUntil,
        blockReason: this.status.blockReason,
      });

      console.error(`[ApiGuard] Circuit breaker tripped. Reason: ${this.status.blockReason}`);

      if (this.unblockTimeout) clearTimeout(this.unblockTimeout);

      this.unblockTimeout = window.setTimeout(() => {
        this.reset();
      }, COOLDOWN_MS + 500);
    } else if (errorCount > 0) {
      this.updateStatus({ state: 'DEGRADED' });
    }
  }

  public isBlocked(): boolean {
    if (this.status.isBlocked) {
      if (Date.now() < this.status.blockedUntil) {
        return true;
      } else {
        this.reset();
        return false;
      }
    }
    return false;
  }

  public reset() {
    const wasBlocked = this.status.isBlocked;
    this.errors = [];
    if (this.unblockTimeout) {
      clearTimeout(this.unblockTimeout);
      this.unblockTimeout = null;
    }
    // Clear any persisted cooldown.
    safeSetItem(STORAGE_KEYS.API_GUARD, null);
    this.updateStatus({
      state: 'HEALTHY',
      errorCount: 0,
      isBlocked: false,
      blockedUntil: 0,
      blockReason: null,
    });
    if (wasBlocked) {
      console.log('[ApiGuard] Cooldown period ended. API calls are now permitted.');
    }
  }

  private cleanupOldErrors() {
    const now = Date.now();
    this.errors = this.errors.filter((error) => now - error.timestamp < TIME_WINDOW_MS);
    this.updateStatus({ errorCount: this.errors.length });
  }
}
export const apiGuard = new ApiGuard();

// --- API Usage Monitor ---
interface UsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}
export interface ApiMonitorStatus {
  sessionCalls: number;
  sessionTokens: number;
  totalCalls: number;
  totalTokens: number;
}
type ApiMonitorListener = (status: ApiMonitorStatus) => void;

class ApiMonitor {
  private status: ApiMonitorStatus;
  private listeners: ApiMonitorListener[] = [];

  constructor() {
    const storedTotals = safeGetItem<{ calls: number; tokens: number }>(STORAGE_KEYS.API_STATS, {
      calls: 0,
      tokens: 0,
    });
    this.status = {
      sessionCalls: 0,
      sessionTokens: 0,
      totalCalls: storedTotals.calls,
      totalTokens: storedTotals.tokens,
    };
  }

  public subscribe(listener: ApiMonitorListener): () => void {
    this.listeners.push(listener);
    listener(this.status);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notifyListeners() {
    for (const listener of this.listeners) {
      listener(this.status);
    }
  }

  public recordCall(usageMetadata?: UsageMetadata) {
    const tokensUsed = usageMetadata?.totalTokenCount || 0;

    this.status.sessionCalls++;
    this.status.sessionTokens += tokensUsed;
    this.status.totalCalls++;
    this.status.totalTokens += tokensUsed;

    this.saveTotals();
    this.notifyListeners();
  }

  public resetSession() {
    this.status.sessionCalls = 0;
    this.status.sessionTokens = 0;
    this.notifyListeners();
  }

  public resetAll() {
    this.status = {
      sessionCalls: 0,
      sessionTokens: 0,
      totalCalls: 0,
      totalTokens: 0,
    };
    this.saveTotals();
    this.notifyListeners();
  }

  private saveTotals() {
    safeSetItem(STORAGE_KEYS.API_STATS, {
      calls: this.status.totalCalls,
      tokens: this.status.totalTokens,
    });
  }
}
export const apiMonitor = new ApiMonitor();

// --- Retry Logic & Core Call ---

const isRetryableError = (error: any): boolean => {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  const status = (error as any)?.status || (error as any)?.response?.status;

  if ([429, 500, 503, 504].includes(status)) {
    return true;
  }

  if (
    msg.includes('api key') ||
    msg.includes('invalid_argument') ||
    msg.includes('permission_denied') ||
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 405 ||
    msg.includes('safety') ||
    msg.includes('blocked')
  ) {
    return false;
  }

  return true;
};

const isTimeoutError = (error: any): boolean => {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  const status = (error as any)?.status;
  return status === 504 || msg.includes('timed out') || msg.includes('timeout');
};

/** The provider itself reported it can't serve this model right now (Gemini's
 *  503 "This model is currently experiencing high demand" is the common case)
 *  — as opposed to a bad request, a quota problem, or an ordinary hiccup. */
const isModelOverloadError = (error: any): boolean => {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  const status = (error as any)?.status;
  return status === 503 || /unavailable|overloaded|high demand/.test(msg);
};

/** What `generateContentWithRetry` can be asked for beyond the answer. */
export interface AiRequestOptions {
  /** The wait this call is, when someone is watching it. */
  wait?: AiWait;
  /** With `wait: 'marking'`: this marking will also write an improved answer. */
  withRewrite?: boolean;
  /** With `wait: 'marking'`: reads the marking that arrives ahead of its improved answer. */
  readMarking?: (text: string) => EvaluationResult;
}

/** What one call to one model reports. */
interface AiCallOptions {
  /**
   * Told how the call is going: sent, thinking, writing, retrying. Asking for this is also
   * what makes the server stream its progress. Without it a call is silent, so background
   * work can never move the bar on a marking the student is watching.
   */
  onProgress?: (event: EvalProgressEvent) => void;
  /** The marking as JSON text, once written, ahead of its improved answer. */
  onMarking?: (text: string) => void;
}

const callGeminiWithRetry = async <T>(
  apiCall: () => Promise<T>,
  {
    maxRetries = MAX_RETRIES,
    maxTimeoutRetries = MAX_TIMEOUT_RETRIES,
    onProgress = () => {},
  }: {
    maxRetries?: number;
    maxTimeoutRetries?: number;
    onProgress?: (event: EvalProgressEvent) => void;
  } = {}
): Promise<T> => {
  if (apiGuard.isBlocked()) {
    throw new ApiKeyError(
      apiGuard.getStatus().blockReason ||
        'API calls are temporarily blocked due to high error rates. Please wait a moment.'
    );
  }

  let attempt = 0;
  let timeoutRetries = 0;
  let inProgressPolls = 0;
  const callStart = Date.now();
  while (true) {
    try {
      onProgress({
        phase: attempt === 0 ? 'sending' : 'retrying',
        message: attempt === 0 ? 'Sending to AI...' : `Retrying (attempt ${attempt + 1})...`,
        attempt: attempt + 1,
        maxAttempts: maxRetries + 1,
        elapsedMs: Date.now() - callStart,
      });

      // The timer is cleared once the race settles — otherwise every call
      // leaves a timer pending, which keeps test runners (and Node) awake
      // long after the response has been handled.
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const result = await Promise.race([
        apiCall(),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(
            () =>
              reject(
                Object.assign(
                  new Error(
                    'API request timed out. The AI model is taking longer than expected — this is common for complex evaluations. Please try again.'
                  ),
                  { status: 504 }
                )
              ),
            API_TIMEOUT
          );
        }),
      ]).finally(() => clearTimeout(timeoutId));

      apiGuard.reset();
      onProgress({
        phase: 'parsing',
        message: 'Processing response...',
        elapsedMs: Date.now() - callStart,
      });
      return result;
    } catch (error: any) {
      if (error instanceof ProxyUnavailableError) {
        throw error;
      }

      // Paywall answers, not faults: the allowance is spent, or the plan does
      // not include this feature. The service is healthy — retrying would just
      // burn the user's time and poison the circuit breaker's error rate — so
      // both surface immediately.
      if (
        error instanceof EvaluationLimitError ||
        error instanceof FeatureLockedError ||
        error instanceof CourseLockedError
      ) {
        throw error;
      }

      // Our own first attempt at this submit is still being marked. Wait for its outcome
      // rather than sending a new request, which the server would charge again. Not a
      // fault, so it stays out of the circuit breaker.
      if (error?.code === 'marking_in_progress') {
        inProgressPolls++;
        if (inProgressPolls > MARKING_IN_PROGRESS_MAX_POLLS) {
          throw new Error(
            'Your answer is still being marked on the server. Wait a moment and check your feedback before you submit it again.'
          );
        }
        onProgress({
          phase: 'waiting',
          message: 'Still marking your answer from the first attempt…',
          elapsedMs: Date.now() - callStart,
        });
        await new Promise((resolve) => setTimeout(resolve, MARKING_IN_PROGRESS_POLL_MS));
        continue;
      }

      // The server could not read the daily allowance and this caller is over the small
      // one that applies meanwhile (api/_lib/quota.ts). That clears in minutes, not
      // seconds, so retrying only spends it, and another model would be refused the same
      // way. Neither the model nor the provider is at fault, so the circuit breaker and
      // the "high demand" reroute stay out of it. The server's sentence says what to do.
      if (error?.code === 'quota_unavailable') throw error;

      apiGuard.recordError(error);

      const errorMsg = error instanceof Error ? error.message : String(error);
      const status = (error as any)?.status;

      if (
        errorMsg.includes('API key not valid') ||
        status === 403 ||
        errorMsg.includes('PERMISSION_DENIED')
      ) {
        throw new ApiKeyError(
          'The AI service would not accept this request. Try again later, or tell your teacher if it keeps happening.'
        );
      }

      if (status === 400 || errorMsg.includes('INVALID_ARGUMENT')) {
        console.error(`[API Fatal] Invalid Request: ${errorMsg}`);
        throw error;
      }

      // A server with no key for this engine says so with a 500, which reads as a passing
      // fault. It is not: three retries only made the student wait 15 seconds to be told.
      const noServerKey = /server is missing \w+_api_key/i.test(errorMsg);

      if (status === 404 || errorMsg.includes('NOT_FOUND') || noServerKey) {
        // Shown to students in the marking panel, so it says what they can do.
        // The engine's name and the provider's reason are in the console.
        console.error(`[API Fatal] Engine unavailable: ${errorMsg}`);
        throw new Error(
          'This AI model is unavailable right now. Try again later, or tell your teacher if it keeps happening.'
        );
      }

      if (status === 429) {
        if (/daily ai limit/i.test(errorMsg)) {
          throw new QuotaExceededError(errorMsg);
        }
        if (isFreeTierZeroQuota(errorMsg)) {
          // The fallback reroutes to another engine before a student sees this, so
          // it reads only when no engine can take the request.
          throw new QuotaExceededError(
            'This marker has used up its free allowance for now. Try again later.',
            true
          );
        }
        throw new QuotaExceededError(humaniseRateLimitMessage(errorMsg));
      }

      if (!isRetryableError(error)) {
        console.error(`[API Fatal] Non-retryable error: ${errorMsg}`);
        throw error;
      }

      const isTimeout = isTimeoutError(error);
      const effectiveMaxRetries = isTimeout ? maxTimeoutRetries : maxRetries;

      const isQuotaError =
        status === 429 ||
        errorMsg.includes('429') ||
        new RegExp('rate limit|resource_exhausted|quota', 'i').test(errorMsg);

      if (isTimeout) {
        timeoutRetries++;
        if (timeoutRetries > maxTimeoutRetries) {
          const elapsed = Math.round((Date.now() - callStart) / 1000);
          console.error(
            `[API Fail] Timed out after ${elapsed}s total (${timeoutRetries} timeout retries).`
          );
          // The marking panel adds the advice for a timeout (shorten the answer,
          // try again), so this line only says what happened.
          throw new ModelOverloadedError(`The marker timed out after ${elapsed} seconds.`);
        }
      }

      if (attempt < effectiveMaxRetries) {
        attempt++;
        const baseDelay = BASE_DELAY * Math.pow(2, attempt);
        const jitter = Math.random() * 1000;
        const delay = Math.min(baseDelay + jitter, 20000);

        const reason = isTimeout ? 'Timeout' : isQuotaError ? 'Rate Limit' : 'Transient Error';
        console.warn(
          `[API Retry] ${reason} (${errorMsg}). Retrying in ${Math.round(delay)}ms... (Attempt ${attempt}/${effectiveMaxRetries})`
        );

        // Students see this under "Marking your response", so it says what is
        // happening in plain words. The reason code above stays in the console.
        const plainReason = isTimeout
          ? 'The marker is slow to reply.'
          : isQuotaError
            ? 'The marker is busy.'
            : 'The marker hit a problem.';
        onProgress({
          phase: 'retrying',
          message: `${plainReason} Trying again (${attempt} of ${effectiveMaxRetries}).`,
          attempt: attempt + 1,
          maxAttempts: effectiveMaxRetries + 1,
          elapsedMs: Date.now() - callStart,
        });

        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      if (isQuotaError) {
        // App.tsx keys its quota overlay on the "Usage Limit Reached" prefix.
        throw new QuotaExceededError(
          'Usage Limit Reached: The marker has used its allowance for now. Please try again later.'
        );
      }

      const elapsed = Math.round((Date.now() - callStart) / 1000);
      console.error(
        `[API Fail] AI call failed after ${attempt} retries (${elapsed}s total).`,
        error
      );
      // This path serves marking and generation alike, so the wording names
      // neither. The provider's own text stays in the console above.
      const finalMessage = `The AI is unavailable after ${elapsed} seconds. Try again in a moment.`;
      if (isModelOverloadError(error)) {
        throw new ModelOverloadedError(finalMessage);
      }
      throw new Error(finalMessage);
    }
  }
};

// --- Request De-duplication ---
// Collapses concurrent identical requests (e.g. a double-clicked "Evaluate")
// into a single in-flight API call so we never pay for the same call twice.
const inFlightRequests = new Map<string, Promise<GenerateContentResponse>>();

const hashRequest = (request: any): string => {
  const str = JSON.stringify(request);
  let h = 0x811c9dc5n;
  for (let i = 0; i < str.length; i++) {
    h ^= BigInt(str.charCodeAt(i));
    h = BigInt.asUintN(64, h * 0x100000001b3n);
  }
  return h.toString(36);
};

const dedupedExecute = async (
  request: any,
  call: AiCallOptions & { maxTimeoutRetries?: number } = {}
): Promise<GenerateContentResponse> => {
  const key = hashRequest(request);

  const existing = inFlightRequests.get(key);
  if (existing) {
    console.log('[AI] Reusing in-flight identical request (de-duplicated).');
    return existing;
  }

  const promise = executeGenerateContent(request, call);
  inFlightRequests.set(key, promise);

  try {
    return await promise;
  } finally {
    inFlightRequests.delete(key);
  }
};

/**
 * Makes one AI call: retries it, moves it to another model when its own cannot answer and,
 * when it is a wait someone is watching, reports how it is going and remembers how long it took.
 */
export const generateContentWithRetry = async (
  request: any,
  { wait, withRewrite, readMarking }: AiRequestOptions = {}
): Promise<GenerateContentResponse> => {
  if (!wait) return generateWithFallback(request);
  const start = Date.now();
  const report = progressOf(wait).begin({ withRewrite });
  try {
    const response = await generateWithFallback(request, {
      onProgress: report,
      onMarking: (text) => {
        try {
          const marking = readMarking?.(text);
          if (marking) report({ phase: 'rewriting', message: '', marking });
        } catch {
          /* the finished answer follows, and says what is wrong if anything is */
        }
      },
    });
    recordWait(wait, Date.now() - start);
    report({ phase: 'done', message: '' });
    return response;
  } catch (error) {
    report({ phase: 'error', message: '' });
    throw error;
  }
};

// Models already reported as overloaded this session, so the user is only
// notified once per model rather than on every retried call.
const overloadNoticeShown = new Set<string>();

// Test seam: the notice Set is module-level and persists for the session, so
// suites that assert once-per-model notice counts must clear it between cases.
// Mirrors quotaNotifier._resetQuotaListeners.
export const _resetOverloadNotices = (): void => {
  overloadNoticeShown.clear();
};

const generateWithFallback = async (
  request: any,
  // `rerouted` is set when this call is itself an overload reroute, so a second
  // overload cannot ping-pong back to the original model (A→B→A). Kept in a
  // param rather than on `request` so it never leaks into the proxy body.
  opts: AiCallOptions & { rerouted?: boolean } = {}
): Promise<GenerateContentResponse> => {
  const { onProgress, onMarking } = opts;
  // A model that ran out of time once is likely to again, and the student has already waited
  // for it. So where another model can take over, it does at once; only a call with nowhere
  // to go tries the same model a second time.
  const canReroute =
    !opts.rerouted &&
    request?.provider === 'gemini' &&
    typeof request?.model === 'string' &&
    getOverloadFallback(request.model) !== null;
  try {
    return await dedupedExecute(request, {
      onProgress,
      onMarking,
      maxTimeoutRetries: canReroute ? 0 : MAX_TIMEOUT_RETRIES,
    });
  } catch (error) {
    // Free-tier zero-quota fallback: the selected Gemini model can NEVER
    // succeed on this key (limit: 0), so rerun this request on the free-tier
    // Gemini engine and reroute the rest of the session away from the dead
    // model (see aiConfig.resolveTarget). One toast, first time only.
    const fallback = getGeminiFreeTierFallback();
    if (
      error instanceof QuotaExceededError &&
      error.zeroFreeTierQuota &&
      request?.provider === 'gemini' &&
      typeof request?.model === 'string' &&
      request.model !== fallback.model
    ) {
      const firstTime = markModelQuotaDead(request.model);
      if (firstTime) {
        const deadLabel = getModelByProviderModel(request.model)?.label ?? request.model;
        const fallbackLabel = getModelByProviderModel(fallback.model)?.label ?? fallback.model;
        notifyAiNotice(
          `${deadLabel} has no quota on the free plan right now, so ${fallbackLabel} is being used for this session.`
        );
      }
      console.warn(
        `[AI Fallback] ${request.model} has zero free-tier quota; retrying on ${fallback.model}.`
      );
      onProgress?.({
        phase: 'fallback',
        message: `Switching to ${getModelByProviderModel(fallback.model)?.label ?? 'Flash'} (free-tier fallback)`,
      });
      return dedupedExecute(
        { ...request, provider: fallback.provider, model: fallback.model },
        { onProgress, onMarking }
      );
    }

    // Overload fallback: the model exhausted its retries because the
    // provider can't currently serve it (503/"high demand") or wouldn't
    // respond in time, not because the request or the quota is bad. Retry
    // once on a sibling model rather than failing the whole call. One notice
    // per overloaded model per session, matching the zero-quota fallback.
    if (
      error instanceof ModelOverloadedError &&
      request?.provider === 'gemini' &&
      typeof request?.model === 'string' &&
      !opts.rerouted
    ) {
      const overloadFallback = getOverloadFallback(request.model);
      if (overloadFallback && overloadFallback.model !== request.model) {
        const firstTime = !overloadNoticeShown.has(request.model);
        if (firstTime) {
          overloadNoticeShown.add(request.model);
          const busyLabel = getModelByProviderModel(request.model)?.label ?? request.model;
          const fallbackLabel =
            getModelByProviderModel(overloadFallback.model)?.label ?? overloadFallback.model;
          // "High demand" is the provider's own term, and the wording tests pin it.
          notifyAiNotice(
            `${busyLabel} is under high demand right now, so ${fallbackLabel} is being used instead.`
          );
        }
        console.warn(
          `[AI Fallback] ${request.model} is overloaded/unavailable; retrying on ${overloadFallback.model}.`
        );
        onProgress?.({
          phase: 'fallback',
          message: `Switching to ${getModelByProviderModel(overloadFallback.model)?.label ?? overloadFallback.model} (high demand)...`,
        });
        // Re-enter the full retry path (not a raw dedupedExecute) so the sibling
        // gets its own retries and, critically, the zero-quota free-tier fallback
        // if this key cannot serve it either — otherwise a hard QuotaExceededError
        // escapes when a free-tier-safe model was one hop away. `rerouted` stops a
        // second overload from ping-ponging back to the original model.
        return generateWithFallback(
          { ...request, provider: overloadFallback.provider, model: overloadFallback.model },
          { onProgress, onMarking, rerouted: true }
        );
      }
    }
    throw error;
  }
};

// Builds the request headers, attaching the caller's Supabase access token
// when a session exists so the server-side proxy can authenticate the request.
// In mock mode (Supabase unconfigured) or for guests with no session, only the
// content-type header is sent and the proxy's auth gate is correspondingly off.
const buildProxyHeaders = async (): Promise<Record<string, string>> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  // In mock mode this branch is skipped with no await at all, so a local
  // student's request goes out on exactly the same tick as before, and the
  // client library is never loaded.
  if (isSupabaseConfigured) {
    try {
      const supabase = await getSupabase();
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (token) headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      /* no session available — send unauthenticated and let the server decide */
    }
  }
  return headers;
};

/**
 * The reason in a proxy error body. Provider errors passed through the proxy nest the text
 * one level down ({ error: { message } }), so it is unwrapped, not stringified.
 */
const errorDetail = (body: unknown): string => {
  const { error, message } = (body ?? {}) as { error?: unknown; message?: unknown };
  const raw = error || message || '';
  if (typeof raw === 'string') return raw;
  const nested = (raw as { message?: unknown }).message;
  return typeof nested === 'string' ? nested : '';
};

const countsOf = ({ criteria, words }: { criteria?: number; words?: number }) => ({
  ...(criteria ? { criteria } : {}),
  ...(words ? { words } : {}),
});

// Posts a single request to the server-side proxy. Errors are shaped with a
// `.status` field so the existing ApiGuard / retry logic can classify them
// exactly as it did when the SDK threw status-bearing errors directly.
const callProxy = async (
  request: any,
  { onProgress, onMarking }: AiCallOptions = {}
): Promise<GenerateContentResponse> => {
  // Attach an admin-supplied runtime key (local-testing affordance) as a
  // per-request override. Omitted entirely in the common case so normal
  // traffic is unchanged and the server env key is used. See services/runtimeKeys.ts.
  const keyOverride = getRuntimeKeyOverride();
  const payload = keyOverride ? { ...request, __keyOverride: keyOverride } : request;

  // Static hosting (e.g. GitHub Pages without API_BASE_URL): no serverless
  // function exists, so skip the doomed fetch entirely. With runtime keys the
  // provider adapters run directly in the browser; without them we fail fast
  // with a clear message instead of burning a round-trip to get a 404.
  if (IS_STATIC_HOSTING) {
    if (keyOverride) {
      const { callProviderDirect } = await import('./aiDirect');
      return callProviderDirect(payload);
    }
    throw new ProxyUnavailableError(0);
  }

  let res: Response;
  try {
    res = await fetch(GEMINI_PROXY_ENDPOINT, {
      method: 'POST',
      headers: {
        ...(await buildProxyHeaders()),
        ...(onProgress ? { Accept: `${PROGRESS_STREAM_TYPE}, application/json` } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Network-level failure (DNS, timeout, CORS block, proxy down). When
    // runtime keys are available, try the direct-browser path — the proxy
    // might be unreachable but the provider API could still be reachable.
    if (keyOverride) {
      const { callProviderDirect } = await import('./aiDirect');
      return callProviderDirect(payload);
    }
    throw new Error('Network error contacting the AI service. Please try again.');
  }

  if (!res.ok) {
    let detail = '';
    let upgradeRequired: { message: string; used: number; limit: number } | null = null;
    let featureLocked: { message: string; feature: string; requiredPlan: string } | null = null;
    let courseLocked: { message: string; courseId: string } | null = null;
    // The server's machine code for a refusal, when it sent one (e.g. course_required).
    let serverCode: string | null = null;
    try {
      const errBody = await res.json();
      if (typeof errBody?.code === 'string') serverCode = errBody.code;
      // A locked course is its own refusal: it carries upgradeRequired too, so it
      // must be read before the quota branch below, or it would open the wrong prompt.
      if (res.status === 402 && errBody?.code === 'course_locked') {
        courseLocked = {
          message:
            typeof errBody?.error === 'string'
              ? errBody.error
              : 'This course needs a one-off unlock before it can be marked.',
          courseId: typeof errBody?.courseId === 'string' ? errBody.courseId : '',
        };
      } else if (
        res.status === 402 &&
        errBody?.upgradeRequired &&
        typeof errBody?.feature === 'string'
      ) {
        // 402: the free tier's daily evaluation allowance is spent. Recorded
        // here and thrown below — throwing inside this try would be swallowed by
        // its own "no JSON body" catch.
        // A 402 naming a feature is a PLAN gate (this call is not included in
        // what the caller pays for); a 402 without one is the evaluation meter.
        featureLocked = {
          message:
            typeof errBody?.error === 'string'
              ? errBody.error
              : 'This feature is not included in your plan.',
          feature: errBody.feature,
          requiredPlan: typeof errBody?.requiredPlan === 'string' ? errBody.requiredPlan : 'plus',
        };
      } else if (res.status === 402 && errBody?.upgradeRequired) {
        const spent = errBody?.evaluations as { used?: number; limit?: number } | undefined;
        upgradeRequired = {
          message:
            typeof errBody?.error === 'string'
              ? errBody.error
              : "You've used all your free evaluations for today.",
          used: spent?.used ?? 0,
          limit: spent?.limit ?? 0,
        };
      }
      detail = errorDetail(errBody);
      // A 429 carries the caller's spent budget — surface it as the "limit
      // reached" notification instead of just a raw error string.
      if (res.status === 429) observeQuota(errBody?.quota);
    } catch {
      /* response had no JSON body */
    }
    // Paywall, not a fault: fail fast so the retry loop and the circuit
    // breaker stay out of it (see callGeminiWithRetry).
    if (courseLocked) {
      throw new CourseLockedError(courseLocked.message, courseLocked.courseId);
    }
    if (featureLocked) {
      throw new FeatureLockedError(
        featureLocked.message,
        featureLocked.feature,
        featureLocked.requiredPlan
      );
    }
    if (upgradeRequired) {
      throw new EvaluationLimitError(
        upgradeRequired.message,
        upgradeRequired.used,
        upgradeRequired.limit
      );
    }
    // A 404/405 without a proxy-shaped JSON error means nothing is deployed at
    // the proxy path — a static host (e.g. GitHub Pages without API_BASE_URL)
    // answered the POST with its own error page. With runtime keys pasted, run
    // the provider adapters directly in the browser instead (testing-only
    // fallback; lazy import keeps the adapters out of the common bundle path).
    if ((res.status === 404 || res.status === 405) && !detail) {
      if (keyOverride) {
        const { callProviderDirect } = await import('./aiDirect');
        return callProviderDirect(payload);
      }
      throw new ProxyUnavailableError(res.status);
    }
    const error: any = new Error(detail || `AI service error (${res.status}).`);
    error.status = res.status;
    if (serverCode) error.code = serverCode;
    throw error;
  }

  let json: GenerateContentResponse & { __quota?: unknown };
  if (isProgressStream(res)) {
    const result = await readProgressStream(res, (event) => {
      if (event.type === 'marking') onMarking?.(event.text);
      else onProgress?.({ phase: event.stage, message: '', ...countsOf(event) });
    });
    if (result.status !== 200) {
      // The provider failed after the stream had opened. Shaped as it is above.
      const error: any = new Error(
        errorDetail(result.body) || `AI service error (${result.status}).`
      );
      error.status = result.status;
      throw error;
    }
    json = result.body as typeof json;
  } else {
    json = await res.json();
  }
  // The proxy stamps the caller's post-call usage onto every authenticated
  // response so the client can warn as the budget runs low (80% / 100%)
  // without a separate round trip. Ignored downstream; consumers read the
  // provider fields (text / candidates / usageMetadata).
  if (json && typeof json === 'object' && json.__quota) {
    observeQuota(json.__quota as { used: number; limit: number });
  }
  return json as GenerateContentResponse;
};

const executeGenerateContent = async (
  request: any,
  { maxTimeoutRetries, ...call }: AiCallOptions & { maxTimeoutRetries?: number }
): Promise<GenerateContentResponse> => {
  const response = await callGeminiWithRetry<GenerateContentResponse>(
    () => callProxy(request, call),
    { maxTimeoutRetries, onProgress: call.onProgress }
  );

  if (response?.usageMetadata) {
    apiMonitor.recordCall(response.usageMetadata);
  }

  if (response?.candidates && response.candidates.length > 0) {
    const candidate = response.candidates[0];
    if (candidate.finishReason && candidate.finishReason !== 'STOP') {
      console.warn(`[Gemini] Candidate finished with reason: ${candidate.finishReason}`);
      if (candidate.finishReason === 'SAFETY') {
        throw new Error(
          'The AI response was blocked due to safety settings. Please modify your prompt and try again.'
        );
      }
      if (candidate.finishReason === 'RECITATION') {
        throw new Error('The AI response was blocked due to recitation (copyright) checks.');
      }
    }
  }

  if (!response?.candidates || response.candidates.length === 0) {
    throw new Error(
      'The AI returned an empty response. This may be due to high demand or content restrictions. Please try again.'
    );
  }

  return response;
};

export const safeJsonParse = <T>(jsonString: string): T | null => {
  if (!jsonString) return null;

  const tryParseCandidate = (candidate: string): T | null => {
    try {
      return JSON.parse(candidate);
    } catch {
      return null;
    }
  };

  const extractBalancedJson = (source: string, startIndex: number): string | null => {
    const stack: string[] = [];
    let inString = false;
    let escape = false;

    for (let i = startIndex; i < source.length; i++) {
      const char = source[i];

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

      if (char === '{' || char === '[') {
        stack.push(char);
        continue;
      }

      if (char === '}' || char === ']') {
        const last = stack.pop();
        if (!last) return null;

        const isMatch = (last === '{' && char === '}') || (last === '[' && char === ']');
        if (!isMatch) return null;

        if (stack.length === 0) {
          return source.slice(startIndex, i + 1);
        }
      }
    }

    return null;
  };

  // 1. Try parsing directly
  const directParse = tryParseCandidate(jsonString);
  if (directParse !== null) return directParse;

  // 2. Try extracting from markdown code blocks
  const markdownMatch = jsonString.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (markdownMatch && markdownMatch[1]) {
    const markdownParse = tryParseCandidate(markdownMatch[1]);
    if (markdownParse !== null) {
      return markdownParse;
    }
  }

  // 3. Search line starts for standalone JSON payloads after model prose or thinking traces.
  for (let i = 0; i < jsonString.length; i++) {
    const isLineStart = i === 0 || jsonString[i - 1] === '\n' || jsonString[i - 1] === '\r';
    if (!isLineStart) continue;

    let candidateStart = i;
    while (candidateStart < jsonString.length && /\s/.test(jsonString[candidateStart])) {
      candidateStart++;
    }

    const openingChar = jsonString[candidateStart];
    if (openingChar !== '{' && openingChar !== '[') continue;

    const candidate = extractBalancedJson(jsonString, candidateStart);
    if (!candidate) continue;

    const parsedCandidate = tryParseCandidate(candidate);
    if (parsedCandidate !== null) {
      return parsedCandidate;
    }
  }

  return null;
};
