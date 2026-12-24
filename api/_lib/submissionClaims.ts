/**
 * One charge per marking submission (schema §36). The browser stamps each
 * deliberate submit with an opaque id (`__submissionId`) and reuses it for its
 * automatic retries. api/gemini.ts claims that id here before anything is charged,
 * so a retry of a submit that already answered gets the same answer back, and a
 * retry of one still running waits, instead of spending a second evaluation.
 *
 * Fail-open, like the other metering in this folder: if the claim cannot be read
 * (schema §36 not applied yet, Supabase unreachable, no service-role key), the
 * request goes ahead as it did before this module existed, and a warning says so.
 * Nothing here logs an answer or feedback; only error messages are logged.
 */
import { getSupabaseAdmin } from './supabaseAdmin.js';

/**
 * How long a claim stays live without an answer. It must outlast the longest the
 * marking function can run (vercel.json maxDuration is 120s), so a claim still held
 * by a live request is never taken over.
 */
export const CLAIM_LEASE_SECONDS = 150;

/** Upper bound on one claim RPC, as quota.ts does for its own calls. */
const CLAIM_TIMEOUT_MS = 5000;

const SUBMISSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SubmissionClaim =
  /** Go ahead. `evaluationSpent` / `aiUnits` say what an earlier attempt at this submit already took. */
  | { state: 'claimed'; evaluationSpent: boolean; aiUnits: number }
  /** Already answered: hand `result` (the provider's raw response) over again. */
  | { state: 'replay'; result: unknown }
  /** Another request holds the live claim. Charge nothing; wait and ask again. */
  | { state: 'in_progress' };

/** The submit id the browser stamped on this request, if it is a well-formed UUID. */
export const submissionIdOf = (body: unknown): string | null => {
  const id = (body as { __submissionId?: unknown } | null | undefined)?.__submissionId;
  return typeof id === 'string' && SUBMISSION_ID.test(id) ? id.toLowerCase() : null;
};

/** The part of a Supabase RPC reply this module reads. */
interface RpcReply {
  data?: unknown;
  error?: { message: string } | null;
}

const withTimeout = (work: PromiseLike<RpcReply>, ms: number): Promise<RpcReply> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<RpcReply>((resolve) => {
    timer = setTimeout(() => resolve({ data: null, error: { message: 'timed out' } }), ms);
  });
  return Promise.race([Promise.resolve(work), timeout]).finally(() => clearTimeout(timer));
};

const warn = (action: string, detail: unknown): void => {
  const message =
    detail instanceof Error
      ? detail.message
      : typeof detail === 'object' && detail !== null && 'message' in detail
        ? String((detail as { message: unknown }).message)
        : String(detail);
  console.warn(`[submission] ${action} unavailable (marking proceeds without the claim):`, message);
};

/**
 * Claims the submit for this account. Null when the claim cannot be read, in which
 * case the caller proceeds exactly as it did before claims existed.
 */
export const claimSubmission = async (
  userId: string,
  submissionId: string
): Promise<SubmissionClaim | null> => {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  try {
    const { data, error } = await withTimeout(
      admin.rpc('claim_marking_submission', {
        p_user: userId,
        p_submission: submissionId,
        p_lease_seconds: CLAIM_LEASE_SECONDS,
      }),
      CLAIM_TIMEOUT_MS
    );
    if (error || !data || typeof (data as { state?: unknown }).state !== 'string') {
      warn('claim_marking_submission', error ?? 'no verdict');
      return null;
    }
    const verdict = data as {
      state: string;
      evaluation_spent?: boolean;
      ai_units?: number;
      result?: unknown;
    };
    if (verdict.state === 'replay') return { state: 'replay', result: verdict.result };
    if (verdict.state === 'in_progress') return { state: 'in_progress' };
    if (verdict.state === 'claimed') {
      return {
        state: 'claimed',
        evaluationSpent: verdict.evaluation_spent === true,
        aiUnits: typeof verdict.ai_units === 'number' ? verdict.ai_units : 0,
      };
    }
    warn('claim_marking_submission', `unknown state "${verdict.state}"`);
    return null;
  } catch (e) {
    warn('claim_marking_submission', e);
    return null;
  }
};

/** Records what the claimed submit has been charged, straight after the charge. */
export const noteSubmissionSpend = async (
  userId: string,
  submissionId: string,
  spend: { evaluation?: boolean; aiUnits?: number }
): Promise<void> => {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  try {
    const { error } = await withTimeout(
      admin.rpc('note_marking_spend', {
        p_user: userId,
        p_submission: submissionId,
        p_evaluation: spend.evaluation === true,
        p_ai_units: spend.aiUnits ?? 0,
      }),
      CLAIM_TIMEOUT_MS
    );
    if (error) warn('note_marking_spend', error);
  } catch (e) {
    warn('note_marking_spend', e);
  }
};

/** Keeps the provider's answer so a replay can hand it over. */
export const completeSubmission = async (
  userId: string,
  submissionId: string,
  result: unknown
): Promise<void> => {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  try {
    const { error } = await withTimeout(
      admin.rpc('complete_marking_submission', {
        p_user: userId,
        p_submission: submissionId,
        p_result: result,
      }),
      CLAIM_TIMEOUT_MS
    );
    if (error) warn('complete_marking_submission', error);
  } catch (e) {
    warn('complete_marking_submission', e);
  }
};

/** Removes a claim that produced no answer, so a later attempt starts clean. */
export const releaseSubmission = async (userId: string, submissionId: string): Promise<void> => {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  try {
    const { error } = await withTimeout(
      admin.rpc('release_marking_submission', { p_user: userId, p_submission: submissionId }),
      CLAIM_TIMEOUT_MS
    );
    if (error) warn('release_marking_submission', error);
  } catch (e) {
    warn('release_marking_submission', e);
  }
};
