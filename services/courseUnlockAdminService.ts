/**
 * What the course unlocks panel reads and changes (components/CourseUnlocksPanel.tsx):
 * the catalogue, the unlock rows, and the admin grant and revoke.
 *
 * Two stores answer the same calls. On a deployment with Supabase it is the real one
 * (schema §34): the catalogue under its admin RLS, the rows an admin can read, and the
 * grant_course_unlock / revoke_course_unlock RPCs, which refuse anyone but an admin. On
 * the test site it is this browser's store (services/courseUnlockDemo.ts), which adds a
 * test refund and an "expire now", because a real one has Stripe and a clock for those.
 */
import { getSupabase } from './supabaseClient';
import {
  courseUnlocksDemoMode,
  expireDemoUnlockNow,
  getDemoState,
  grantDemoUnlock,
  refundDemoPurchase,
  revokeDemoUnlock,
  setDemoCatalogueFree,
} from './courseUnlockDemo';

export type UnlockStatus = 'active' | 'expired' | 'revoked' | 'refunded';

export interface UnlockRowView {
  id: string;
  /** The account's id in the store: a username on the test site, a uuid on Supabase. */
  accountId: string;
  /** How the account reads on screen. */
  accountLabel: string;
  /** The username, when the label is a display name. Two people can share a display name. */
  accountUsername?: string;
  courseId: string;
  source: 'purchase' | 'grant';
  grantedAt: string;
  expiresAt: string | null;
  status: UnlockStatus;
}

export interface UnlockAdminResult {
  ok: boolean;
  error?: string;
}

/** How many unlock rows the panel lists, newest first. */
export const UNLOCK_ROWS_SHOWN = 200;

const statusOf = (
  row: { revokedAt: string | null; expiresAt: string | null; refunded?: boolean },
  now: number = Date.now()
): UnlockStatus => {
  if (row.revokedAt) return row.refunded ? 'refunded' : 'revoked';
  if (row.expiresAt && Date.parse(row.expiresAt) <= now) return 'expired';
  return 'active';
};

const NO_DATABASE: UnlockAdminResult = {
  ok: false,
  error: 'The database is not reachable from here, so nothing was changed.',
};

const messageOf = (error: unknown, fallback: string): string =>
  error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
    ? (error as { message: string }).message
    : fallback;

// ---- Reading ------------------------------------------------------------------

export interface UnlockAdminSnapshot {
  rows: UnlockRowView[];
  /** Courses whose catalogue row says unlock_required = false. */
  catalogueFree: string[];
  /** A sentence to show when the read failed; null when it worked. */
  error: string | null;
}

export const loadUnlockAdminSnapshot = async (): Promise<UnlockAdminSnapshot> => {
  if (courseUnlocksDemoMode()) {
    const state = getDemoState();
    return {
      rows: state.rows.slice(0, UNLOCK_ROWS_SHOWN).map((r) => ({
        id: r.id,
        accountId: r.username,
        accountLabel: r.username,
        courseId: r.courseId,
        source: r.source,
        grantedAt: r.grantedAt,
        expiresAt: r.expiresAt,
        status: statusOf(r),
      })),
      catalogueFree: [...state.catalogueFree],
      error: null,
    };
  }

  const client = await getSupabase().catch(() => null);
  if (!client) {
    return { rows: [], catalogueFree: [], error: 'The database is not reachable from here.' };
  }
  try {
    const [unlocks, catalogue] = await Promise.all([
      client
        .from('course_unlocks')
        .select(
          'id, user_id, course_id, source, granted_at, expires_at, revoked_at, profiles(username, display_name)'
        )
        .order('granted_at', { ascending: false })
        .limit(UNLOCK_ROWS_SHOWN),
      client.from('course_catalogue').select('course_id, unlock_required'),
    ]);
    if (unlocks.error || catalogue.error) {
      return {
        rows: [],
        catalogueFree: [],
        error: messageOf(
          unlocks.error ?? catalogue.error,
          'The course unlocks could not be read. The schema may not be migrated (§34).'
        ),
      };
    }
    type Row = {
      id: string;
      user_id: string;
      course_id: string;
      source: 'purchase' | 'grant';
      granted_at: string;
      expires_at: string | null;
      revoked_at: string | null;
      profiles?: { username?: string | null; display_name?: string | null } | null;
    };
    const rows = ((unlocks.data ?? []) as unknown as Row[]).map((r) => ({
      id: r.id,
      accountId: r.user_id,
      accountLabel: r.profiles?.display_name || r.profiles?.username || r.user_id,
      accountUsername: r.profiles?.display_name ? (r.profiles.username ?? undefined) : undefined,
      courseId: r.course_id,
      source: r.source,
      grantedAt: r.granted_at,
      expiresAt: r.expires_at,
      // A database row does not say why it was revoked; a refund and an admin read alike.
      status: statusOf({ revokedAt: r.revoked_at, expiresAt: r.expires_at }),
    }));
    const catalogueFree = (
      (catalogue.data ?? []) as { course_id: string; unlock_required: boolean }[]
    )
      .filter((c) => c.unlock_required === false)
      .map((c) => c.course_id);
    return { rows, catalogueFree, error: null };
  } catch (e) {
    return {
      rows: [],
      catalogueFree: [],
      error: messageOf(e, 'The course unlocks could not be read.'),
    };
  }
};

// ---- Changing -----------------------------------------------------------------

/** course_catalogue.unlock_required for one course. */
export const setCatalogueUnlockRequired = async (
  courseId: string,
  unlockRequired: boolean
): Promise<UnlockAdminResult> => {
  if (courseUnlocksDemoMode()) {
    setDemoCatalogueFree(courseId, !unlockRequired);
    return { ok: true };
  }
  const client = await getSupabase().catch(() => null);
  if (!client) return NO_DATABASE;
  const { error } = await client.from('course_catalogue').upsert(
    {
      course_id: courseId,
      unlock_required: unlockRequired,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'course_id' }
  );
  return error
    ? { ok: false, error: messageOf(error, 'The catalogue was not changed.') }
    : { ok: true };
};

/**
 * grant_course_unlock(). `account` is a demo username on the test site, and a username
 * on a real deployment, looked up to the account's id first. Null expiry never expires.
 */
export const grantCourseUnlock = async (
  account: string,
  courseId: string,
  expiresAt: string | null
): Promise<UnlockAdminResult> => {
  const name = account.trim();
  if (!name) return { ok: false, error: 'Say which account gets the unlock.' };
  if (courseUnlocksDemoMode()) {
    grantDemoUnlock(name, courseId, expiresAt);
    return { ok: true };
  }
  const client = await getSupabase().catch(() => null);
  if (!client) return NO_DATABASE;
  const { data: profile, error: lookupError } = await client
    .from('profiles')
    .select('id')
    .eq('username', name)
    .maybeSingle();
  if (lookupError)
    return { ok: false, error: messageOf(lookupError, 'The account could not be looked up.') };
  const userId = (profile as { id?: string } | null)?.id;
  if (!userId) return { ok: false, error: `No account has the username "${name}".` };
  const { error } = await client.rpc('grant_course_unlock', {
    p_user: userId,
    p_course: courseId,
    p_expires_at: expiresAt,
  });
  return error
    ? { ok: false, error: messageOf(error, 'The unlock was not granted.') }
    : { ok: true };
};

/** revoke_course_unlock(): every active unlock the account holds for the course. */
export const revokeCourseUnlock = async (
  accountId: string,
  courseId: string
): Promise<UnlockAdminResult> => {
  if (courseUnlocksDemoMode()) {
    revokeDemoUnlock(accountId, courseId);
    return { ok: true };
  }
  const client = await getSupabase().catch(() => null);
  if (!client) return NO_DATABASE;
  const { error } = await client.rpc('revoke_course_unlock', {
    p_user: accountId,
    p_course: courseId,
  });
  return error
    ? { ok: false, error: messageOf(error, 'The unlock was not revoked.') }
    : { ok: true };
};

/** Test site only: what a full Stripe refund does to the purchase it paid for. */
export const testRefundPurchase = (rowId: string): UnlockAdminResult =>
  courseUnlocksDemoMode() && refundDemoPurchase(rowId) > 0
    ? { ok: true }
    : { ok: false, error: 'Only an active test purchase can be refunded here.' };

/** Test site only: moves an unlock's expiry to now. */
export const testExpireNow = (rowId: string): UnlockAdminResult =>
  courseUnlocksDemoMode() && expireDemoUnlockNow(rowId) > 0
    ? { ok: true }
    : { ok: false, error: 'Only an active unlock can be expired.' };
