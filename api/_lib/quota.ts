/**
 * Server-side AI usage quotas (per user, with per-role/group defaults).
 *
 * Why this exists: the auth gate (auth.ts) stops ANONYMOUS spending, but any
 * signed-in student could still hammer the proxy and burn the provider
 * budget. consume_ai_quota() (supabase/schema.sql §11) atomically spends one
 * unit of the caller's daily allowance — per-user override → role default →
 * built-in 50 — and this module surfaces the verdict to the handler.
 *
 * Fail-open by design: if the RPC is missing (schema §11 not applied yet) or
 * Supabase is unreachable, the request is ALLOWED and a warning is logged.
 * Otherwise deploying the proxy ahead of the migration would brick every AI
 * feature; the auth gate still protects against anonymous abuse in that
 * window. Like the auth gate, quotas are disabled entirely when the server
 * has no Supabase configured (mock-mode parity).
 */
import { getSupabaseAdmin } from './supabaseAdmin.js';
import { createClient } from '@supabase/supabase-js';

/**
 * Upper bound on any single Supabase request made from the request path. A
 * stalled Supabase would otherwise hold the call until Vercel's 60s kill returns
 * a non-JSON 504. The fail-open paths below turn the abort into "allowed" (or
 * "not gated"), exactly as they do for any other error.
 */
const SUPABASE_TIMEOUT_MS = 5000;

/** How long recordAiModelUsage may hold its caller before giving up waiting. */
const RECORD_USAGE_WAIT_MS = 1500;

/** fetch with a deadline; a caller-supplied signal is honoured as well. */
const timedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const timeout = AbortSignal.timeout(SUPABASE_TIMEOUT_MS);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
};

export interface QuotaVerdict {
  allowed: boolean;
  used: number;
  limit: number;
  /**
   * Which budget the verdict is about: the caller's personal daily allowance
   * ('user') or their school's shared pool ('school', schema §12). Absent on
   * databases that pre-date the schools migration — treat as 'user'.
   */
  scope?: 'user' | 'school';
  /**
   * Units this call spent, from consume_ai_quota_units(). Absent on a verdict
   * from the one-unit consume_ai_quota(), which is one unit when allowed. Only
   * meaningful when `allowed`: a refused call spends nothing.
   */
  units?: number;
  /**
   * Set when the quota could not be read (a database fault or a timeout) and this
   * call is over the small allowance admitted during such a fault. Refused, nothing
   * spent. Not a daily limit: the proxy answers 503, not 429.
   */
  outage?: boolean;
}

export const isQuotaEnabled = (): boolean =>
  Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY);

/**
 * Whether a Supabase error means consume_ai_quota_units() is not in the database
 * yet (the migration has not been applied). PostgREST reports a missing function
 * as PGRST202 and Postgres as 42883. Matched on the function's own name, so a
 * different error from the function (its own validation message, say) is not
 * mistaken for a missing one.
 */
const isMissingUnitsFunction = (error: { code?: string; message?: string }): boolean => {
  if (error.code === '42883' || error.code === 'PGRST202') return true;
  const message = error.message ?? '';
  return (
    /does not exist|could not find the function/i.test(message) &&
    message.includes('consume_ai_quota_units')
  );
};

/**
 * What a missing function means: the database has not had this schema applied. That
 * is a deployment state, not a fault, so it stays unmetered as it always has.
 */
const isMissingFunction = (error: { code?: string; message?: string }, name: string): boolean => {
  if (error.code === '42883' || error.code === 'PGRST202') return true;
  const message = error.message ?? '';
  return /does not exist|could not find the function/i.test(message) && message.includes(name);
};

/**
 * Small allowance for a call whose quota could not be read, while the quota check is
 * failing for a reason that is not a missing schema (a timeout, an outage, a reply
 * that makes no sense). Before this, such a call was simply allowed and unmetered, so
 * a database fault, or a flood that causes one, made every AI call free for its length.
 *
 * Kept in memory, so it is per serverless instance, not global. The real ceiling is
 * roughly the instance count times these figures. It bounds what a fault can cost:
 * a student in a brief fault can still mark a few answers, and a sustained fault or a
 * flood is held to FALLBACK_INSTANCE_CALLS a minute per instance.
 */
export const FALLBACK_USER_CALLS = 10;
export const FALLBACK_USER_WINDOW_MS = 10 * 60 * 1000;
export const FALLBACK_INSTANCE_CALLS = 30;
export const FALLBACK_INSTANCE_WINDOW_MS = 60 * 1000;
const FALLBACK_MAX_KEYS = 5000;

const fallbackByKey = new Map<string, number[]>();
let fallbackInstanceStamps: number[] = [];

/**
 * The key a caller's fallback allowance is kept under: the `sub` claim of the access
 * token, so one student's allowance follows them across tokens. The token has already
 * been verified by the handler before this runs, so the unverified payload is only used
 * to pick a bucket, never to decide who the caller is. A token without a readable
 * `sub` keys on the token itself.
 */
const fallbackKeyOf = (accessToken: string): string => {
  const payload = accessToken.split('.')[1];
  if (payload) {
    try {
      const sub = (
        JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: unknown }
      ).sub;
      if (typeof sub === 'string' && sub) return sub;
    } catch {
      /* not a JWT payload: key on the token */
    }
  }
  return accessToken;
};

/** Drops keys with no call left in their window, so the map cannot grow without bound. */
const pruneFallback = (now: number): void => {
  for (const [key, stamps] of fallbackByKey) {
    if (stamps.every((t) => now - t >= FALLBACK_USER_WINDOW_MS)) fallbackByKey.delete(key);
  }
  if (fallbackByKey.size > FALLBACK_MAX_KEYS) fallbackByKey.clear();
};

/**
 * Whether a call may go ahead during a quota fault. Counts the call when it does.
 * Exported for the tests; `now` is injectable for the same reason.
 */
export const admitFallbackCall = (key: string, now: number = Date.now()): boolean => {
  fallbackInstanceStamps = fallbackInstanceStamps.filter(
    (t) => now - t < FALLBACK_INSTANCE_WINDOW_MS
  );
  if (fallbackInstanceStamps.length >= FALLBACK_INSTANCE_CALLS) return false;
  const recent = (fallbackByKey.get(key) ?? []).filter((t) => now - t < FALLBACK_USER_WINDOW_MS);
  if (recent.length >= FALLBACK_USER_CALLS) {
    fallbackByKey.set(key, recent);
    return false;
  }
  recent.push(now);
  fallbackByKey.set(key, recent);
  fallbackInstanceStamps.push(now);
  if (fallbackByKey.size > FALLBACK_MAX_KEYS) pruneFallback(now);
  return true;
};

/** Test hook: clears the fallback allowance. */
export const resetFallbackAllowance = (): void => {
  fallbackByKey.clear();
  fallbackInstanceStamps = [];
};

/**
 * The verdict for a call whose quota could not be read. A missing function stays
 * unmetered (null). Anything else is admitted against the fallback allowance (null,
 * nothing spent), or refused with `outage` once that allowance is used up.
 */
const onUnreadableQuota = (accessToken: string, missingFunction: boolean): QuotaVerdict | null => {
  if (missingFunction) return null;
  if (admitFallbackCall(fallbackKeyOf(accessToken))) return null;
  return { allowed: false, used: 0, limit: 0, scope: 'user', outage: true };
};

/**
 * Spend `units` of the caller's daily budget. One unit (the default) is the
 * one-unit consume_ai_quota() exactly as before; more than one goes through
 * consume_ai_quota_units(). Returns null when the call may go ahead without a
 * verdict: Supabase is unconfigured, the schema is not applied, or the quota could not
 * be read and the call is inside the fallback allowance (see admitFallbackCall). A
 * verdict with `outage` set refuses a call the fallback allowance no longer covers.
 *
 * Before the units migration is applied, a multi-unit call falls back to the
 * one-unit RPC, so deploying the proxy ahead of the SQL still works. That charges
 * one unit rather than `units`; the verdict says so (no `units` field), and the
 * proxy refunds only what the verdict says was spent.
 */
export const consumeAiQuota = async (
  accessToken: string,
  units = 1
): Promise<QuotaVerdict | null> => {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;

  try {
    // The user's own JWT scopes the RPC: consume_ai_quota() reads auth.uid(),
    // so a caller can only ever spend their own allowance.
    const client = createClient(url, anonKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` }, fetch: timedFetch },
    });
    if (units > 1) {
      const { data, error } = await client.rpc('consume_ai_quota_units', { p_units: units });
      if (!error && data && typeof (data as QuotaVerdict).allowed === 'boolean') {
        return data as QuotaVerdict;
      }
      if (error && isMissingUnitsFunction(error)) {
        console.warn(
          '[quota] consume_ai_quota_units not in the database yet — charging one unit instead'
        );
      } else {
        console.warn(
          '[quota] consume_ai_quota_units unavailable — fallback allowance applies:',
          error?.message ?? 'malformed response'
        );
        return onUnreadableQuota(accessToken, false);
      }
    }
    const { data, error } = await client.rpc('consume_ai_quota');
    if (error || !data || typeof (data as QuotaVerdict).allowed !== 'boolean') {
      console.warn(
        '[quota] consume_ai_quota unavailable — fallback allowance applies:',
        error?.message ?? 'malformed response'
      );
      return onUnreadableQuota(
        accessToken,
        Boolean(error && isMissingFunction(error, 'consume_ai_quota'))
      );
    }
    return data as QuotaVerdict;
  } catch (e) {
    console.warn('[quota] unexpected failure — fallback allowance applies:', e);
    return onUnreadableQuota(accessToken, false);
  }
};

/**
 * Give back units spent by consumeAiQuota(accessToken, units), when the provider
 * call then fails before an answer exists. Best-effort, like refundEvaluation: a
 * missed refund costs the student some calls, so every error is logged and
 * swallowed rather than thrown into the request.
 *
 * Runs with the SERVICE ROLE, for the verified user id, because
 * refund_ai_quota_units() is deliberately not callable by end users: a refund a
 * student could call themselves would give back every unit they spend, and the
 * daily allowance would never run out.
 */
export const refundAiQuotaUnits = async (userId: string, units: number): Promise<void> => {
  const admin = getSupabaseAdmin();
  if (!admin || units < 1) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<{ error: { message: string } }>((resolve) => {
      timer = setTimeout(() => resolve({ error: { message: 'timed out' } }), SUPABASE_TIMEOUT_MS);
    });
    const { error } = await Promise.race([
      admin.rpc('refund_ai_quota_units', { p_user: userId, p_units: units }),
      timeout,
    ]);
    if (error) {
      console.warn('[quota] refund_ai_quota_units failed (units not returned):', error.message);
    }
  } catch (e) {
    console.warn('[quota] refund_ai_quota_units failed (units not returned):', e);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Verdict from the free-tier evaluation gate. `limit: -1` with
 * `unlimited: true` means the caller is staff or on a paid plan and isn't
 * metered at all.
 */
export interface EvaluationVerdict {
  allowed: boolean;
  used: number;
  limit: number;
  unlimited: boolean;
}

/**
 * Spend one of the caller's daily free evaluations (schema §14).
 *
 * This is the paywall's headline limit — 5 marked answers a day on the free
 * plan. It used to live only in localStorage, so clearing site data reset it;
 * the client counter is now just an optimistic display and THIS is the gate.
 *
 * Fail-open on the same terms as consumeAiQuota: a missing RPC (schema not
 * migrated) or an unreachable Supabase returns null, meaning "allowed".
 */
export const consumeEvaluation = async (accessToken: string): Promise<EvaluationVerdict | null> => {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;

  try {
    // The user's own JWT scopes the RPC: consume_evaluation() reads auth.uid(),
    // so a caller can only ever spend their own allowance.
    const client = createClient(url, anonKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` }, fetch: timedFetch },
    });
    const { data, error } = await client.rpc('consume_evaluation');
    if (error || !data || typeof (data as EvaluationVerdict).allowed !== 'boolean') {
      console.warn(
        '[quota] consume_evaluation unavailable — allowing evaluation (fail-open):',
        error?.message ?? 'malformed response'
      );
      return null;
    }
    return data as EvaluationVerdict;
  } catch (e) {
    console.warn('[quota] consume_evaluation failed — allowing evaluation (fail-open):', e);
    return null;
  }
};

/**
 * Give back the evaluation consumeEvaluation() spent, when the marking call then
 * fails before an answer exists (AI quota refused, provider error). Best-effort:
 * a missed refund costs the student one free evaluation, so every error is
 * logged and swallowed rather than thrown into the request.
 *
 * Runs with the SERVICE ROLE, for the verified user id, because
 * refund_evaluation() is deliberately not callable by end users: a refund a
 * student could call themselves would be unlimited free marking.
 */
export const refundEvaluation = async (userId: string): Promise<void> => {
  const admin = getSupabaseAdmin();
  if (!admin) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<{ error: { message: string } }>((resolve) => {
      timer = setTimeout(() => resolve({ error: { message: 'timed out' } }), SUPABASE_TIMEOUT_MS);
    });
    const { error } = await Promise.race([
      admin.rpc('refund_evaluation', { p_user: userId }),
      timeout,
    ]);
    if (error) {
      console.warn('[quota] refund_evaluation failed (evaluation not returned):', error.message);
    }
  } catch (e) {
    console.warn('[quota] refund_evaluation failed (evaluation not returned):', e);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * The caller's entitlement plan, as Postgres resolves it (schema §17).
 *
 * Mirrors `getUserPlan()` on the client — admin → school, an explicit paid
 * `stripe_plan`, an active school licence, the teacher staff perk, then free —
 * but from data the caller cannot edit. This is what makes a paid-feature gate
 * real rather than decorative.
 *
 * Fail-open on the same terms as the quota calls: a missing RPC (schema not
 * migrated), an unconfigured Supabase or a transient failure returns null,
 * which callers must treat as "don't gate". A billing lookup that breaks must
 * never take marking down with it.
 */
export const resolveCallerPlan = async (
  accessToken: string
): Promise<'free' | 'plus' | 'school' | null> => {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;

  try {
    const client = createClient(url, anonKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` }, fetch: timedFetch },
    });
    const { data, error } = await client.rpc('caller_plan');
    if (error || (data !== 'free' && data !== 'plus' && data !== 'school')) {
      console.warn(
        '[quota] caller_plan unavailable — not gating by plan (fail-open):',
        error?.message ?? `unexpected value ${JSON.stringify(data)}`
      );
      return null;
    }
    return data;
  } catch (e) {
    console.warn('[quota] caller_plan failed — not gating by plan (fail-open):', e);
    return null;
  }
};

/**
 * The back-up plan check for the paid-feature gate, used only when
 * `resolveCallerPlan` cannot answer. `get_evaluation_status()` is read-only (it
 * spends nothing) and reports `unlimited: true` for staff, paid plans and
 * licensed schools, which is enough to tell a paying caller from a free one.
 * Returns null when this lookup fails too, so the caller decides what a double
 * failure means.
 */
export const resolveCallerUnlimited = async (accessToken: string): Promise<boolean | null> => {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;

  try {
    const client = createClient(url, anonKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` }, fetch: timedFetch },
    });
    const { data, error } = await client.rpc('get_evaluation_status');
    const unlimited = (data as { unlimited?: unknown } | null)?.unlimited;
    if (error || typeof unlimited !== 'boolean') {
      console.warn(
        '[quota] get_evaluation_status unavailable as the back-up plan check:',
        error?.message ?? 'malformed response'
      );
      return null;
    }
    return unlimited;
  } catch (e) {
    console.warn('[quota] get_evaluation_status failed as the back-up plan check:', e);
    return null;
  }
};

/**
 * Best-effort per-model usage tally for the admin dashboard's cost breakdown.
 * REPORTING ONLY: this is completely separate from the budget above — the
 * model a call uses doesn't change the allowance it spends — so any failure
 * here is swallowed and never affects whether the request proceeds. Called
 * after a quota unit has been spent, mirroring that same call. No-ops when
 * Supabase is unconfigured, the RPC is missing (schema not migrated yet), or
 * the model tag is empty.
 */
export const recordAiModelUsage = async (accessToken: string, model: string): Promise<void> => {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey || !model) return;

  // The handler awaits this before the provider call, so it must not hold the
  // request. The write carries on in the background and swallows its own errors;
  // the race only stops the await from waiting on it past RECORD_USAGE_WAIT_MS.
  const write = (async () => {
    try {
      // The user's own JWT scopes the RPC to their auth.uid(), so a caller can
      // only ever record against their own tally.
      const client = createClient(url, anonKey, {
        auth: { persistSession: false },
        global: { headers: { Authorization: `Bearer ${accessToken}` }, fetch: timedFetch },
      });
      const { error } = await client.rpc('record_ai_model_usage', { p_model: model });
      if (error) {
        console.warn('[quota] record_ai_model_usage unavailable (ignored):', error.message);
      }
    } catch (e) {
      console.warn('[quota] record_ai_model_usage failed (ignored):', e);
    }
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.warn('[quota] record_ai_model_usage still pending — continuing (ignored)');
      resolve();
    }, RECORD_USAGE_WAIT_MS);
  });
  try {
    await Promise.race([write, deadline]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Whether the caller is staff (a teacher or an admin), for the request guard
 * (api/_lib/requestGuard.ts), which lets staff send larger calls than a student.
 *
 * Fail-CLOSED, unlike the lookups above: a lookup that breaks answers "not staff",
 * so the call is held to a student's limits rather than let through unbounded. The
 * cost of that is a staff syllabus import refused during an outage, which a retry
 * mends; the cost of failing open is an unbounded bill.
 */
export const resolveCallerIsStaff = async (accessToken: string): Promise<boolean> => {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return false;

  try {
    const client = createClient(url, anonKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` }, fetch: timedFetch },
    });
    const { data, error } = await client.rpc('is_reviewer');
    if (error) {
      console.warn(
        '[quota] is_reviewer unavailable — holding the call to student limits:',
        error.message
      );
      return false;
    }
    return data === true;
  } catch (e) {
    console.warn('[quota] is_reviewer failed — holding the call to student limits:', e);
    return false;
  }
};
