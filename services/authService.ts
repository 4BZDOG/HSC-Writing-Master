import {
  authReturnUrl,
  staffRegistrationKind,
  type StaffRegistrationKind,
} from '../utils/registrationPath';
import { User, UserRole, UserPreferences, UserStats } from '../types';
import {
  safeSetItem,
  safeGetItem,
  loadUserProfile,
  saveUserProfile,
  STORAGE_KEYS,
} from '../utils/storageUtils';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from './supabaseConfig';
import { getSupabase } from './supabaseClient';
import { notifyAiNotice } from './quotaNotifier';
import type { Provider } from '@supabase/auth-js';
import {
  isSignupEnabled,
  resolveAllowedDomains,
  isEmailDomainAllowed,
  allowedDomainMessage,
} from './signupPolicy';
import {
  clearPendingAccountType,
  readPendingParentChoice,
  rememberPendingAccountType,
} from './pendingAccountType';

// Surfaced when the durable IndexedDB profile write fails (quota, private
// browsing) so a silent data-loss no longer looks like a successful save. App
// wires subscribeAiNotices to a toast.
const warnProfileNotPersisted = (): void => {
  notifyAiNotice(
    'Your profile could not be saved on this device, so recent changes may not persist after you close the tab. ' +
      'Check your browser storage settings or free up space.'
  );
};

const DEFAULT_PREFERENCES: UserPreferences = {
  defaultFocusMode: false,
  autoSave: true,
  highContrast: false,
  showTips: true,
  theme: 'dark', // Default theme
};

/**
 * Defaults for a profile with no stored preferences, taking its theme from
 * the one this device is already showing.
 *
 * A fixed `theme: 'dark'` overrode the choice the student had just made on the
 * sign-in page: a light-theme device went dark the moment the first profile
 * was written — accepting the agreement, on a first sign-in — and in Supabase
 * mode on every sign-in until the student saved a theme from their profile.
 * A theme the profile HAS stored still wins; this only fills the gap.
 */
const defaultPreferences = (): UserPreferences => {
  let theme: UserPreferences['theme'] = DEFAULT_PREFERENCES.theme;
  try {
    // Raw, like the writer in App.tsx and the preload in index.html.
    if (window.localStorage.getItem(STORAGE_KEYS.THEME) === 'light') theme = 'light';
  } catch {
    /* storage unavailable — keep the default */
  }
  return { ...DEFAULT_PREFERENCES, theme };
};

const DEFAULT_STATS: UserStats = {
  xp: 0,
  level: 1,
  questionsAnswered: 0,
  totalWordsWritten: 0,
  averageBand: 0,
  lastActive: Date.now(),
  streakDays: 1,
};

/**
 * Human names for the SSO providers the login page offers. Supabase's provider
 * ids are not what a student calls them — nobody signing in with a school
 * account thinks of it as "azure".
 */
const PROVIDER_LABELS: Partial<Record<Provider, string>> = {
  google: 'Google',
  azure: 'Microsoft',
  github: 'GitHub',
};

const MOCK_USERS: Record<string, { password: string; role: UserRole; name: string }> = {
  admin: { password: 'admin', role: 'admin', name: 'Administrator' },
  teacher: { password: 'teacher', role: 'teacher', name: 'Teacher User' },
  user: { password: 'user', role: 'user', name: 'Student User' },
  // Shows the parent dashboard in mock mode. Its linking and checkout need an
  // online account, and the dashboard says so rather than failing silently.
  parent: { password: 'parent', role: 'parent', name: 'Parent User' },
};

/**
 * What kind of account a sign-up creates. A student is the default and sends
 * no account type at all. Only `parent` is sent to the profile trigger.
 * Staff selections route to an access request after sign-in.
 */
export type SignUpAccountType = 'student' | 'parent' | StaffRegistrationKind;

/**
 * The demo (mock) accounts exist for local development and evaluation. A
 * production build only offers them when explicitly opted in — otherwise a
 * deploy that forgot its Supabase env vars would silently ship a working
 * admin/admin login. Guest access (read-only, local-only) is not gated.
 */
export const isDemoAuthEnabled = (): boolean =>
  Boolean(import.meta.env.DEV) || import.meta.env.VITE_ENABLE_DEMO_AUTH === 'true';

// Helper to calculate daily streak
const calculateStreak = (stats: UserStats): UserStats => {
  const now = new Date();
  const last = new Date(stats.lastActive);

  // Normalize to midnight to compare calendar days
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const lastDate = new Date(last.getFullYear(), last.getMonth(), last.getDate()).getTime();

  const oneDay = 1000 * 60 * 60 * 24;
  const diffTime = today - lastDate;
  const diffDays = Math.round(diffTime / oneDay);

  let newStreak = stats.streakDays;

  if (diffDays === 1) {
    // User logged in yesterday, increment streak
    newStreak += 1;
  } else if (diffDays > 1) {
    // Missed a day or more, reset streak
    newStreak = 1;
  }
  // If diffDays === 0, do nothing (streak continues for today)

  return {
    ...stats,
    streakDays: Math.max(1, newStreak),
    lastActive: Date.now(),
  };
};

// ----------------------------------------------------------------------------
// Supabase role / profile mapping
// ----------------------------------------------------------------------------

interface ProfileRow {
  username?: string | null;
  display_name?: string | null;
  role?: string | null;
  preferences?: Partial<UserPreferences> | null;
  stats?: Partial<UserStats> | null;
  stripe_plan?: string | null;
  plan_period_end?: string | null;
}

/**
 * Supabase uses `admin | teacher | student`; the app uses `admin | teacher |
 * user | guest`. Teachers keep their own role: they can curate content and
 * moderate the review queue (the server's `is_reviewer()` covers both roles)
 * but do NOT get system-administration tools — see utils/permissions.ts for
 * the capability mapping.
 */
export const mapSupabaseRole = (role?: string | null): UserRole => {
  switch (role) {
    case 'admin':
      return 'admin';
    case 'teacher':
      return 'teacher';
    case 'parent':
      return 'parent';
    case 'student':
      return 'user';
    default:
      return 'user';
  }
};

export const mapProfileToUser = (
  authEmail: string | undefined,
  profile: ProfileRow | null
): User => {
  const username = profile?.username || authEmail || 'user';
  const stripePlan = profile?.stripe_plan as User['stripePlan'];
  return {
    username,
    role: mapSupabaseRole(profile?.role),
    displayName: profile?.display_name || username,
    preferences: { ...defaultPreferences(), ...(profile?.preferences || {}) },
    stats: { ...DEFAULT_STATS, ...(profile?.stats || {}) },
    ...(stripePlan && stripePlan !== 'free' ? { stripePlan } : {}),
    ...(profile?.plan_period_end ? { planPeriodEnd: profile.plan_period_end } : {}),
  };
};

// ----------------------------------------------------------------------------
// Mock auth (used when Supabase is not configured) — unchanged behaviour
// ----------------------------------------------------------------------------

const mockLogin = async (username: string, password: string): Promise<User> => {
  if (!isDemoAuthEnabled()) {
    throw new Error(
      'Sign-in is not configured for this deployment. Configure Supabase ' +
        '(VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) or explicitly enable the ' +
        'demo accounts with VITE_ENABLE_DEMO_AUTH=true.'
    );
  }

  // Simulate network delay
  await new Promise((resolve) => setTimeout(resolve, 800));

  const userLower = username.toLowerCase();
  const mockUser = MOCK_USERS[userLower];

  if (mockUser && mockUser.password === password) {
    // Try to load existing profile from IndexedDB to get persistent stats/prefs
    let fullUser = await loadUserProfile(userLower);

    if (!fullUser) {
      // Initialize new profile for first-time login
      fullUser = {
        username: userLower,
        role: mockUser.role,
        displayName: mockUser.name,
        preferences: defaultPreferences(),
        stats: { ...DEFAULT_STATS },
      };
      // Give the demo accounts a term's worth of history so the features that
      // read accumulated use are not empty on a first look. Only on first login
      // — an existing profile is the developer's own work and is left alone.
      const { hydrateDemoProfile } = await import('./demoFixtures');
      fullUser = await hydrateDemoProfile(fullUser);
    }

    // Update streak and last active
    fullUser.stats = calculateStreak(fullUser.stats);

    const profileSaved = await saveUserProfile(fullUser);
    safeSetItem(STORAGE_KEYS.AUTH_USER, fullUser);
    if (!profileSaved) warnProfileNotPersisted();

    return fullUser;
  } else {
    throw new Error('Invalid username or password');
  }
};

// ----------------------------------------------------------------------------
// Supabase auth (used when configured)
// ----------------------------------------------------------------------------

/**
 * The client, for code that only runs when Supabase is configured. It throws
 * rather than returning null, so a mistaken call fails loudly.
 */
const requireSupabase = async (): Promise<SupabaseClient> => {
  const client = await getSupabase();
  if (!client) throw new Error('Supabase is not configured.');
  return client;
};

/**
 * Reads the caller's profile row. THROWS on a failed read (network/REST error)
 * and returns null only when the row genuinely does not exist. The distinction
 * matters: callers write stats/preferences back to this row, and treating a
 * transient read failure as "no profile" would overwrite the user's real data
 * with defaults (and downgrade a cached admin to 'user').
 */
const fetchProfile = async (userId: string): Promise<ProfileRow | null> => {
  // stripe_plan / plan_period_end are what the Stripe webhook writes after a
  // purchase — omitting them here silently broke the entire upgrade loop
  // (users paid, the plan never reached the client).
  const client = await requireSupabase();
  const { data: profile, error } = await client
    .from('profiles')
    .select('username, display_name, role, preferences, stats, stripe_plan, plan_period_end')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(`Profile fetch failed: ${error.message}`);
  return profile as ProfileRow | null;
};

/** Best-effort write-back of streak/preferences; only call with real data. */
const persistProfileState = async (userId: string, user: User): Promise<void> => {
  const client = await requireSupabase();
  await client
    .from('profiles')
    .update({ stats: user.stats, preferences: user.preferences })
    .eq('id', userId);
};

/**
 * School seat licence and school membership, read in one soft query.
 *
 * A member of a school with a live licence holds the 'school' plan (the webhook
 * keeps schools.plan_status in sync; past_due keeps the plan, the same grace rule
 * as personal subscriptions). The query runs as a SEPARATE soft read so a
 * database that predates the licence columns degrades to "no school plan"
 * instead of failing the whole sign-in.
 *
 * It also carries WHICH school the user belongs to (`schoolId`, `schoolName`).
 * The client cannot otherwise tell "attached to an unlicensed school" from "no
 * school at all", and the two get different routes: a teacher at an unlicensed
 * school can buy seats, a teacher with no school has to ask an admin to add
 * them. Same query, not a second round trip.
 *
 * The plan is the HIGHER of the personal plan and the licence, not whichever
 * arrived first. A teacher with their own Plus in a licensed school holds School:
 * the licence is what covers the cohort reports, and Plus does not. Mirrors
 * caller_plan() (schema §17), which the server enforces with the same order.
 */
export const applySchoolPlan = async (userId: string, user: User): Promise<User> => {
  try {
    const client = await requireSupabase();
    const { data, error } = await client
      .from('profiles')
      .select(
        'school_id, school:school_id (name, plan_status, plan_period_end, plan_cancel_at_period_end)'
      )
      .eq('id', userId)
      .maybeSingle();
    if (error || !data) return user;
    const school = (Array.isArray(data.school) ? data.school[0] : data.school) as {
      name?: string;
      plan_status?: string;
      plan_period_end?: string | null;
      plan_cancel_at_period_end?: boolean | null;
    } | null;
    const schoolId = typeof data.school_id === 'string' ? data.school_id : undefined;
    const schoolName = typeof school?.name === 'string' ? school.name : undefined;

    // Replace, rather than spread, so a school the user has since left is not
    // carried forward by a stale session copy.
    const next: User = { ...user };
    delete next.schoolId;
    delete next.schoolName;
    if (schoolId) next.schoolId = schoolId;
    if (schoolName) next.schoolName = schoolName;

    const licensed = ['active', 'trialing', 'past_due'].includes(school?.plan_status ?? '');
    // Already at School by a personal plan: nothing above it to resolve to.
    if (!licensed || user.stripePlan === 'school') return next;

    // The licence outranks a personal Plus, so its renewal date replaces the
    // personal one. Cleared when the licence has none, rather than left to show
    // the personal subscription's date against the school's plan.
    delete next.planPeriodEnd;
    delete next.planCancelAtPeriodEnd;
    next.stripePlan = 'school';
    if (school?.plan_period_end) next.planPeriodEnd = school.plan_period_end;
    // Carried so the profile can tell "renews then" from "stops then". A
    // database that predates the column returns undefined, which reads as
    // "renewing" — the behaviour before this existed.
    if (school?.plan_cancel_at_period_end === true) next.planCancelAtPeriodEnd = true;
    return next;
  } catch {
    return user;
  }
};

/**
 * Onboarding state — the accepted agreement version and the quick-start guide
 * the user has seen. A SEPARATE soft query for the same reason as
 * `applySchoolPlan`: a database that predates the agreement migration would
 * fail the main profile select, and losing sign-in over an onboarding column
 * is a far worse outcome than re-prompting someone to accept.
 *
 * `fallback` carries the locally cached values so a failed query degrades to
 * "what we already knew" rather than wiping a recorded acceptance.
 */
const applyOnboardingState = async (
  userId: string,
  user: User,
  fallback?: User | null
): Promise<User> => {
  const withFallback = (u: User): User => ({
    ...u,
    ...(fallback?.agreement && !u.agreement ? { agreement: fallback.agreement } : {}),
    ...(fallback?.quickStartSeenVersion && !u.quickStartSeenVersion
      ? { quickStartSeenVersion: fallback.quickStartSeenVersion }
      : {}),
  });

  try {
    const client = await requireSupabase();
    const { data, error } = await client
      .from('profiles')
      .select('agreement_version, agreement_accepted_at, quick_start_seen_version')
      .eq('id', userId)
      .maybeSingle();
    if (error || !data) return withFallback(user);

    const version = data.agreement_version as string | null;
    const acceptedAt = Date.parse((data.agreement_accepted_at as string | null) ?? '');
    const quickStart = data.quick_start_seen_version as string | null;

    return withFallback({
      ...user,
      ...(version
        ? { agreement: { version, acceptedAt: Number.isNaN(acceptedAt) ? Date.now() : acceptedAt } }
        : {}),
      ...(quickStart ? { quickStartSeenVersion: quickStart } : {}),
    });
  } catch {
    return withFallback(user);
  }
};

/**
 * Marker appended to the password-reset return URL.
 *
 * Under PKCE a recovery link and an OAuth sign-in are indistinguishable on
 * arrival — both are a bare `?code=`. Rather than race `PASSWORD_RECOVERY`
 * against `SIGNED_IN` and hope, the reset email carries its own query flag.
 */
export const PASSWORD_RESET_PARAM = 'mode=reset';
export const PASSWORD_RESET_QUERY = `?${PASSWORD_RESET_PARAM}`;

/**
 * Strip credential fragments and the reset marker from the address bar, so a
 * refresh or a copied URL does not carry a token (or re-enter the reset flow).
 */
const clearAuthRedirectParams = (): void => {
  try {
    const url = new URL(window.location.href);
    for (const name of [
      'code',
      'error',
      'error_code',
      'error_description',
      'access_token',
      'refresh_token',
      'type',
    ]) {
      url.searchParams.delete(name);
    }
    if (url.searchParams.get('mode') === 'reset') url.searchParams.delete('mode');
    if (
      /(?:^#|&)(?:access_token|refresh_token|type|error|error_code|error_description)=/.test(
        url.hash
      )
    ) {
      url.hash = '';
    }
    if (url.href !== window.location.href)
      window.history.replaceState(window.history.state, '', url);
  } catch {
    // Auth has already completed.
  }
};

/**
 * Applies a parent choice made on the sign-up form before the redirect (see
 * loginWithOAuth). It runs before the profile is read, so the user comes back as
 * a parent with no reload.
 *
 * It never blocks the sign-in. A refusal (the account is older than 30 minutes,
 * or already holds work) leaves a student account, and `onNotice` says so. The
 * choice is forgotten whatever the outcome.
 */
const applyPendingParentChoice = async (
  client: SupabaseClient,
  authUser: { app_metadata?: { provider?: string } },
  onNotice?: (message: string) => void
): Promise<void> => {
  if (!readPendingParentChoice()) {
    clearPendingAccountType();
    return;
  }
  try {
    const { error } = await client.rpc('claim_parent_account');
    if (error) throw error;
  } catch {
    const provider = authUser.app_metadata?.provider;
    const label = provider ? PROVIDER_LABELS[provider as Provider] : undefined;
    const who = label ? `${label} account` : 'account';
    onNotice?.(
      `This ${who} already has a student account, so it stays a student account. ` +
        'To make a parent account, sign up with a different email.'
    );
  } finally {
    clearPendingAccountType();
  }
};

/**
 * Turn an authenticated Supabase user into the app's `User`, applying
 * everything a session is expected to carry: profile row, streak, school plan,
 * onboarding state, and the localStorage cache the UI reads on next load.
 *
 * Shared by the OAuth callback and the password-reset completion. Both hold a
 * session and no password, so neither can go through `supabaseLogin` — and a
 * second hand-rolled copy of this sequence is exactly how one of them ends up
 * quietly missing the school plan or the agreement state.
 */
const hydrateSessionUser = async (authUser: { id: string; email?: string }): Promise<User> => {
  let profile: ProfileRow | null = null;
  let profileReadOk = true;
  try {
    profile = await fetchProfile(authUser.id);
  } catch {
    // Transient read failure: continue with session defaults, but do NOT write
    // those defaults back over the real row.
    profileReadOk = false;
  }

  let user = mapProfileToUser(authUser.email ?? '', profile);
  user.accountId = authUser.id;
  user.stats = calculateStreak(user.stats);
  user = await applySchoolPlan(authUser.id, user);
  user = await applyOnboardingState(authUser.id, user, authService.getCurrentUser());

  if (profileReadOk) {
    await persistProfileState(authUser.id, user);
  }

  safeSetItem(STORAGE_KEYS.AUTH_USER, user);
  return user;
};

const supabaseLogin = async (email: string, password: string): Promise<User> => {
  const client = await requireSupabase();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(describeSignInError(error));
  if (!data.user) throw new Error('Invalid username or password');

  let profile: ProfileRow | null = null;
  let profileReadOk = true;
  try {
    profile = await fetchProfile(data.user.id);
  } catch {
    // Transient read failure: continue the login with session defaults, but
    // remember NOT to write those defaults over the real row.
    profileReadOk = false;
  }

  let user = mapProfileToUser(data.user.email ?? email, profile);
  user.accountId = data.user.id;
  user.stats = calculateStreak(user.stats);
  user = await applySchoolPlan(data.user.id, user);
  user = await applyOnboardingState(data.user.id, user, authService.getCurrentUser());

  if (profileReadOk) {
    await persistProfileState(data.user.id, user);
  }

  safeSetItem(STORAGE_KEYS.AUTH_USER, user);
  return user;
};

/**
 * The two things `signUp` can legitimately produce.
 *
 * They are NOT interchangeable and the caller must branch on them. With email
 * confirmation off (Supabase → Authentication → Settings) the call returns a
 * live session and the user is simply logged in. With it on — the correct
 * setting for anything public — it returns a user with NO session, and the
 * account does nothing until the emailed link is clicked. Collapsing the two
 * would either drop a signed-in user back on the login form or leave someone
 * staring at a spinner waiting for a session that is never coming.
 */
export type SignUpResult =
  | { status: 'active'; user: User }
  | { status: 'confirmation-required'; email: string };

/**
 * Supabase deliberately does not tell you an address is taken: with
 * confirmation on, re-registering an existing email returns a normal-looking
 * user with an EMPTY `identities` array rather than an error. That is
 * anti-enumeration, and it is why this needs detecting explicitly — without it
 * the app cheerfully says "check your email" for an email that will never
 * arrive, which is the single most confusing outcome available here.
 */
const isObfuscatedExistingUser = (user: { identities?: unknown[] | null } | null): boolean =>
  Array.isArray(user?.identities) && user.identities.length === 0;

/** Supabase's raw auth errors, restated for someone creating a school account. */
const describeSignUpError = (message: string, status?: number): string => {
  // A 403 here is the server refusing the account: the "Before User Created" hook
  // (supabase/schema.sql §33) returns its own wording for a closed site, a disallowed
  // domain or a full day. That wording is the one to show, not a generic failure.
  if (status === 403 && message.trim()) return message;
  const m = message.toLowerCase();
  if (m.includes('already registered') || m.includes('already been registered')) {
    return 'An account already exists for that email address. Sign in instead.';
  }
  if (m.includes('password')) {
    return `Password rejected: ${message}`;
  }
  if (m.includes('signups not allowed') || m.includes('signup is disabled')) {
    return 'Account creation is switched off for this deployment. Ask an administrator to create your account.';
  }
  if (m.includes('email address') && m.includes('invalid')) {
    return 'That email address was rejected. Check it for typos.';
  }
  if (m.includes('rate limit') || m.includes('too many')) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  return message;
};

/**
 * Supabase's password sign-in errors, restated. Every failure used to become
 * "Invalid username or password", so a student who was offline, rate-limited
 * or had not yet clicked their confirmation link was told their password was
 * wrong — and went on retyping a password that was right. Only a genuine
 * credential rejection keeps that wording (LoginPage matches on it to say it
 * in full).
 */
const describeSignInError = (error: {
  message?: string;
  name?: string;
  status?: number;
  code?: string;
}): string => {
  const m = (error.message ?? '').toLowerCase();
  // Narrower than isTransientAuthError, which also counts a missing status: at
  // the sign-in form a doubtful case must read as a rejection, not an outage.
  if (
    (error.name ?? '').includes('Retryable') ||
    error.status === 0 ||
    m.includes('failed to fetch')
  ) {
    return 'Could not reach the sign-in service. Check your internet connection and try again.';
  }
  if (error.code === 'email_not_confirmed' || m.includes('email not confirmed')) {
    return (
      'This account has not been confirmed yet. Follow the link in the confirmation ' +
      'email, then sign in. Nothing arrived? Check the junk folder.'
    );
  }
  if (error.status === 429 || m.includes('rate limit') || m.includes('too many')) {
    return 'Too many sign-in attempts. Wait a minute and try again.';
  }
  return 'Invalid username or password';
};

/**
 * Auth errors that indicate a transient network problem rather than a
 * rejected/expired session. supabase-js raises AuthRetryableFetchError (status
 * 0 or undefined) when the Auth server is unreachable — being offline must NOT
 * log the user out; the whole point of the IndexedDB cache is offline use.
 */
const isTransientAuthError = (error: { name?: string; status?: number }): boolean =>
  (error.name ?? '').includes('Retryable') || error.status === 0 || error.status === undefined;

/**
 * Re-validates against the live Supabase session rather than trusting the
 * cached localStorage user. Two things this catches that the cache alone
 * cannot: (1) a session that expired/was revoked since the last visit, and
 * (2) a role change made server-side (e.g. an admin promotion) — the cached
 * `role` is otherwise stale until the next full login.
 *
 * Returns `null` only when the session is positively invalid (rejected by the
 * Auth server), signalling the caller to fall back to the login screen. On
 * transient failures (offline, flaky network) the cached user is returned
 * unchanged so the app keeps working from the local cache.
 */
const supabaseRefreshSession = async (cachedUser: User): Promise<User | null> => {
  const client = await requireSupabase();
  const { data, error } = await client.auth.getUser();
  if (error) {
    return isTransientAuthError(error) ? cachedUser : null;
  }
  if (!data.user) {
    return null;
  }

  let profile: ProfileRow | null;
  try {
    profile = await fetchProfile(data.user.id);
  } catch {
    // Session is valid but the profile read failed — keep the cached user
    // (role, stats, preferences intact) and skip the write-back.
    return cachedUser;
  }

  let user = mapProfileToUser(data.user.email ?? cachedUser.username, profile);
  user.accountId = data.user.id;
  user.stats = calculateStreak(user.stats);
  user = await applySchoolPlan(data.user.id, user);
  user = await applyOnboardingState(data.user.id, user, cachedUser);

  await persistProfileState(data.user.id, user);

  safeSetItem(STORAGE_KEYS.AUTH_USER, user);
  return user;
};

/**
 * Removes every Supabase session stored on this device, synchronously, and returns the access
 * token it held. supabase-js keeps the session under `sb-<project>-auth-token`, and the next page
 * load signs in as whatever is stored there.
 */
const takeStoredSupabaseSession = (): string | undefined => {
  if (typeof window === 'undefined') return undefined;
  const storage = window.localStorage;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key && /^sb-.*-auth-token/.test(key)) keys.push(key);
  }
  let accessToken: string | undefined;
  for (const key of keys) {
    if (key.endsWith('-auth-token')) {
      try {
        const session = JSON.parse(storage.getItem(key) ?? 'null') as {
          access_token?: unknown;
        } | null;
        if (typeof session?.access_token === 'string') accessToken = session.access_token;
      } catch {
        // Unreadable: nothing to revoke, but the key is still removed below.
      }
    }
    storage.removeItem(key);
  }
  return accessToken;
};

/**
 * Asks the server to end the session. `global` signs the student out on every device (the Log Out
 * button, as before); `local` ends only this session. Keepalive lets the request finish after the
 * page moves on. Best effort: offline, the device has already forgotten the session.
 */
const revokeSupabaseSession = (accessToken: string, scope: 'global' | 'local'): void => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return;
  void fetch(`${SUPABASE_URL}/auth/v1/logout?scope=${scope}`, {
    method: 'POST',
    keepalive: true,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  }).catch(() => {});
};

/**
 * Removes this device's copy of the Supabase session at once, asks the server to end it, and stops
 * this page refreshing it.
 */
const endLocalSession = (scope: 'global' | 'local'): void => {
  const accessToken = takeStoredSupabaseSession();
  if (accessToken) revokeSupabaseSession(accessToken, scope);
  // This page must not keep refreshing a session it no longer holds.
  void getSupabase()
    .then((client) => client?.auth.stopAutoRefresh())
    .catch(() => {});
};

/**
 * Query and hash parameters that mean a provider, email or reset link is returning to the app. Only
 * such a return may create a session on load.
 */
const AUTH_RETURN_PARAMS = [
  'code',
  'access_token',
  'refresh_token',
  'token_hash',
  'type',
  'mode',
  'error',
  'error_code',
  'error_description',
];

export const authService = {
  login: async (username: string, password: string): Promise<User> => {
    // In Supabase mode the username field is treated as the account email.
    if (isSupabaseConfigured) {
      return supabaseLogin(username, password);
    }
    return mockLogin(username, password);
  },

  /**
   * Create an account with an email and a password.
   *
   * Supabase-only: mock mode has a fixed set of demo logins and nothing to
   * register against, so this refuses rather than pretending to succeed.
   *
   * The domain allowlist is re-checked HERE and not only in the form. The form
   * check is for the person typing; this one is the rule. They read the same
   * `VITE_SIGNUP_ALLOWED_DOMAINS` so they cannot disagree.
   *
   * `display_name` rides along in the user metadata for `handle_new_user`,
   * which creates the `profiles` row on the `auth.users` insert. `username` is
   * deliberately NOT sent — the trigger derives it from the email local part
   * and de-duplicates it, and having two places invent usernames is how you get
   * two different ones.
   *
   * `accountType: 'parent'` is sent as `account_type` so the trigger creates a
   * parent profile. A student sends nothing extra: anything the trigger does
   * not recognise becomes a student, so the default needs no metadata.
   */
  signUp: async (
    email: string,
    password: string,
    displayName?: string,
    accountType: SignUpAccountType = 'student'
  ): Promise<SignUpResult> => {
    const supabase = await getSupabase();
    if (!supabase) {
      throw new Error('Account creation requires Supabase to be configured on this deployment.');
    }
    if (!isSignupEnabled(import.meta.env.VITE_ENABLE_SIGNUP)) {
      throw new Error(
        'Account creation is switched off for this deployment. Ask an administrator to create your account.'
      );
    }

    const trimmedEmail = email.trim();
    const allowed = resolveAllowedDomains(import.meta.env);
    if (!isEmailDomainAllowed(trimmedEmail, allowed)) {
      throw new Error(allowedDomainMessage(allowed));
    }

    const { data, error } = await supabase.auth.signUp({
      email: trimmedEmail,
      password,
      options: {
        data: {
          ...(displayName?.trim() ? { display_name: displayName.trim() } : {}),
          ...(accountType === 'parent' ? { account_type: 'parent' } : {}),
        },
        // Same base-path reasoning as loginWithOAuth: origin alone drops the
        // sub-path on Pages-style hosting and the confirmation link 404s.
        emailRedirectTo: authReturnUrl(staffRegistrationKind(accountType)),
      },
    });

    if (error) throw new Error(describeSignUpError(error.message, error.status));
    if (!data.user) throw new Error('Account creation failed. Try again.');
    if (isObfuscatedExistingUser(data.user)) {
      throw new Error('An account already exists for that email address. Sign in instead.');
    }

    // No session means confirmation is required. Do NOT try to log in here —
    // there is nothing to log in with until the emailed link is followed.
    if (!data.session) {
      return { status: 'confirmation-required', email: trimmedEmail };
    }

    // Confirmation is off, so the account is live. Route through the ordinary
    // login path rather than hand-building a User: it is what applies the
    // streak calculation, the school plan, the onboarding state and the
    // localStorage write, and a second copy of that would drift.
    return { status: 'active', user: await supabaseLogin(trimmedEmail, password) };
  },

  /**
   * Ask Supabase to email a password-reset link.
   *
   * Resolves the same way whether or not an account exists, and the UI says so.
   * Supabase does not report unknown addresses on purpose — "no account with
   * that email" turns a login form into a tool for discovering who has one, and
   * on a school deployment that is a roster of students. The caller must not
   * add the distinction back.
   *
   * NOT gated on the email-domain allowlist, deliberately. An account created
   * before the allowlist was set (or by an admin, outside it) can still sign in
   * with its password, so refusing to reset that password would lock out the
   * one person the feature exists for. There is no relay risk in being open
   * here: Supabase sends nothing to an address that has no account.
   */
  requestPasswordReset: async (email: string): Promise<void> => {
    const supabase = await getSupabase();
    if (!supabase) {
      throw new Error('Password reset requires Supabase to be configured on this deployment.');
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      // A DEDICATED return URL. The recovery link comes back carrying the same
      // `?code=` as an OAuth sign-in, so without a marker of its own the app
      // cannot tell them apart and would silently sign the user in — never
      // showing the form they asked for. `?mode=reset` makes it unambiguous
      // with no event-race. Add this URL to Supabase → Authentication → URL
      // Configuration → Redirect URLs.
      redirectTo: `${window.location.origin}${import.meta.env.BASE_URL ?? '/'}${PASSWORD_RESET_QUERY}`,
    });
    // A rate limit is worth surfacing — it is the one failure the user can act
    // on (wait). Everything else stays quiet so the response cannot be used to
    // probe for accounts.
    if (error && /rate limit|too many/i.test(error.message)) {
      throw new Error('Too many reset emails requested. Wait a minute and try again.');
    }
  },

  /**
   * Is the browser sitting on a password-recovery return?
   *
   * Reads the URL only — no awaiting, no racing an auth event. That is the
   * whole reason `requestPasswordReset` sends a marked redirect: under PKCE a
   * recovery link and an OAuth sign-in both come back as a bare `?code=`, and
   * telling them apart by waiting to see which auth event fires first is a race
   * this does not need to run. `type=recovery` is also accepted, which is what
   * the implicit flow puts in the hash.
   */
  isPasswordRecovery: (): boolean => {
    if (!isSupabaseConfigured || typeof window === 'undefined') return false;
    const url = `${window.location.search}${window.location.hash}`;
    // Matched as a PARAMETER, not as a literal `?mode=reset` prefix. Supabase
    // appends its own `code=` to the redirect_to and we do not control the
    // resulting order — `?code=…&mode=reset` is as likely as `?mode=reset&…`,
    // and a prefix match silently misses it. Missing it is not a cosmetic
    // failure: the return falls through to the OAuth path, the user is signed
    // in without ever being asked for a password, and the reset appears to have
    // done nothing.
    return (
      new RegExp(`[?&#]${PASSWORD_RESET_PARAM}\\b`).test(url) || /[#&?]type=recovery\b/.test(url)
    );
  },

  /**
   * Set the new password, using the session the recovery link established.
   *
   * Returns the signed-in user: proving control of the mailbox IS the
   * authentication, so bouncing them back to the login form to type the
   * password they just chose adds a step and no security.
   */
  completePasswordReset: async (newPassword: string): Promise<User> => {
    const supabase = await getSupabase();
    if (!supabase) {
      throw new Error('Password reset requires Supabase to be configured.');
    }

    const { data, error } = await supabase.auth.updateUser({ password: newPassword });

    if (error) {
      // The common case by far, and the one whose default wording explains
      // nothing: recovery links are single-use and short-lived, so a link
      // opened twice, or tomorrow, arrives with no session behind it.
      if (/session|jwt|token|expired|not authenticated/i.test(error.message)) {
        throw new Error(
          'That reset link has expired or has already been used. Request a new one from the sign-in page.'
        );
      }
      if (/should be different|same as the old/i.test(error.message)) {
        throw new Error('Choose a password you have not used on this account before.');
      }
      throw new Error(error.message);
    }
    if (!data.user) {
      throw new Error(
        'That reset link has expired or has already been used. Request a new one from the sign-in page.'
      );
    }

    clearAuthRedirectParams();
    return hydrateSessionUser(data.user);
  },

  /**
   * Abandon a recovery without setting a password.
   *
   * The link signs the user in to Supabase before they choose anything, so
   * simply navigating away would leave a live session belonging to whoever
   * opened the email — on a shared computer, not necessarily the account
   * holder. Backing out has to sign out.
   */
  cancelPasswordRecovery: async (): Promise<void> => {
    // Clear the URL FIRST, before any await. The marker is what routes the app
    // to the reset screen, so leaving it in place while signOut is in flight
    // means a reload lands back on that screen — and if signOut never completes
    // (offline, network failure) it is never cleared at all, trapping the user
    // on a reset screen whose session is dead: every attempt fails with "link
    // expired" and the login page is unreachable without editing the URL by
    // hand. Local state goes with it, for the same reason.
    clearAuthRedirectParams();
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
    }
    if (isSupabaseConfigured) {
      const supabase = await getSupabase().catch(() => null);
      await supabase?.auth.signOut().catch(() => {});
    }
  },

  loginAsGuest: async (): Promise<User> => {
    await new Promise((resolve) => setTimeout(resolve, 500));

    const guestUser: User = {
      username: 'guest',
      role: 'guest',
      displayName: 'Guest Visitor',
      preferences: defaultPreferences(),
      stats: { ...DEFAULT_STATS },
    };

    safeSetItem(STORAGE_KEYS.AUTH_USER, guestUser);
    return guestUser;
  },

  /**
   * Supabase keeps the account identity. The parent choice uses the existing
   * claim flow, and staff choices return to an authenticated request form.
   */
  loginWithOAuth: async (provider: Provider, accountType?: SignUpAccountType): Promise<void> => {
    const supabase = await getSupabase();
    if (!supabase) {
      throw new Error('OAuth login requires Supabase to be configured.');
    }
    rememberPendingAccountType(accountType === 'parent' ? accountType : undefined);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        // Origin alone drops the base path on sub-path hosting (GitHub Pages
        // serves at /<repo>/) — the provider would bounce the user to a 404
        // and the session tokens would never reach the app.
        redirectTo: authReturnUrl(staffRegistrationKind(accountType)),
        // School computers are shared: always let the student pick the account
        // rather than silently reusing whoever signed in last. This applied to
        // Google alone, which missed the provider a DoE school actually uses —
        // on a classroom PC the second student to sit down was signed straight
        // into the first one's account, with their drafts and their marks.
        // Entra and GitHub take the same parameter.
        queryParams: { prompt: 'select_account' },
        ...(provider === 'azure' ? { scopes: 'email' } : {}),
      },
    });
    // A provider that is not switched on in the Supabase dashboard fails here
    // with "Unsupported provider: provider is not enabled" — accurate, and
    // useless to the student reading it on a login screen. Name the actual
    // remedy instead, and who has to do it.
    if (error) {
      // No redirect happened, so no callback will use the choice.
      clearPendingAccountType();
      if (/provider is not enabled|unsupported provider/i.test(error.message)) {
        throw new Error(
          `${PROVIDER_LABELS[provider] ?? provider} sign-in is not enabled for this deployment. ` +
            'Ask an administrator to enable it in Supabase (Authentication → Providers), ' +
            'or sign in with your email and password.'
        );
      }
      throw new Error(error.message);
    }
  },

  /**
   * `onNotice` receives a sentence to show the person when a sign-up could not
   * become a parent account. The sign-in itself still succeeds.
   */
  handleOAuthCallback: async (
    options: { onNotice?: (message: string) => void } = {}
  ): Promise<User | null> => {
    if (!isSupabaseConfigured) return null;

    // A recovery return carries the same `?code=` as an OAuth sign-in. If this
    // consumed it the user would be signed straight in and never shown the form
    // they asked for — the reset would appear to do nothing. App.tsx checks
    // isPasswordRecovery() first; this is the backstop for any caller that does
    // not.
    if (authService.isPasswordRecovery()) return null;

    const authQuery = new URLSearchParams(window.location.search);
    const authFragment = new URLSearchParams(window.location.hash.slice(1));
    const redirectError = authQuery.get('error') ?? authFragment.get('error');
    if (redirectError) {
      clearPendingAccountType();
      clearAuthRedirectParams();
      throw new Error(
        'Sign-in was cancelled or blocked. Try the account picker again, or use your email and password.'
      );
    }

    // supabase-js processes the provider redirect (URL hash tokens or PKCE
    // ?code exchange) ASYNCHRONOUSLY after the client is created. On a fast
    // mount, getSession() runs before that finishes and reports no session —
    // which used to dump a successfully signed-in user back on the login
    // page until they manually refreshed. When the URL shows we're mid
    // OAuth-return, wait (bounded) for the SIGNED_IN event instead.
    const client = await getSupabase();
    if (!client) return null;
    let session = (await client.auth.getSession()).data.session;

    // No return link in the URL, and no cached user (App only gets here without one). Nobody is
    // signed in on this device, so a session still stored is one a sign-out left behind: an offline
    // sign-out, or a reload before the server answered. Restoring it would sign the previous student
    // back in, so it is ended here instead. Only the one session is ended on the server.
    const returning = AUTH_RETURN_PARAMS.some(
      (name) => authQuery.has(name) || authFragment.has(name)
    );
    if (!returning) {
      if (session) endLocalSession('local');
      return null;
    }

    if (!session) {
      if (!authQuery.has('code') && !authFragment.has('access_token')) return null;

      session = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          subscription.unsubscribe();
          resolve(null);
        }, 8000);
        const {
          data: { subscription },
        } = client.auth.onAuthStateChange((_event, s) => {
          if (s) {
            clearTimeout(timer);
            subscription.unsubscribe();
            resolve(s);
          }
        });
      });
    }
    if (!session?.user) {
      clearPendingAccountType();
      clearAuthRedirectParams();
      throw new Error('Sign-in could not finish. Try again, or use your email and password.');
    }
    const authUser = session.user;

    // Mirror the deployment's client sign-in policy. This check is a hint the
    // browser can skip. The server enforces the same domains through the Before
    // User Created hook, but only once it is switched on in the dashboard (see
    // supabase/README.md, "Sign-up limits").
    const allowedDomains = resolveAllowedDomains(import.meta.env);
    if (allowedDomains.length > 0 && !isEmailDomainAllowed(authUser.email ?? '', allowedDomains)) {
      // Drop the session before raising, or the rejected user stays signed in
      // to Supabase and a refresh walks straight past this check.
      await client.auth.signOut().catch(() => {});
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
      }
      clearPendingAccountType();
      clearAuthRedirectParams();
      throw new Error(
        `${authUser.email ?? 'That account'} cannot be used here. ` +
          allowedDomainMessage(allowedDomains)
      );
    }

    await applyPendingParentChoice(client, authUser, options.onNotice);
    const user = await hydrateSessionUser(authUser);

    clearAuthRedirectParams();

    return user;
  },

  logout: (): void => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
    }
    if (isSupabaseConfigured) {
      // Synchronous, so a reload that follows at once cannot bring the session back. supabase-js
      // clears its stored session only after the server accepts the sign-out, which an offline
      // device never gets, so the session would otherwise stay on a shared computer.
      endLocalSession('global');
    }
  },

  getCurrentUser: (): User | null => {
    return safeGetItem<User | null>(STORAGE_KEYS.AUTH_USER, null);
  },

  // Called on app mount to ensure streak is updated even if user didn't explicitly log out.
  // Returns null when a cached Supabase user no longer has a valid session
  // (expired/revoked) — the caller should send them back to the login screen.
  refreshSession: async (user: User): Promise<User | null> => {
    if (user.role === 'guest') return user;

    if (isSupabaseConfigured) {
      // Offline, the client library may fail to load. Keep the cached user, as a
      // network failure does, rather than reading it as a rejected session.
      const client = await getSupabase().catch(() => null);
      return client ? supabaseRefreshSession(user) : user;
    }

    const updatedStats = calculateStreak(user.stats);

    // Only save if something changed (e.g. date changed)
    if (
      updatedStats.streakDays !== user.stats.streakDays ||
      updatedStats.lastActive !== user.stats.lastActive
    ) {
      const updatedUser = { ...user, stats: updatedStats };
      await authService.updateUser(updatedUser);
      return updatedUser;
    }
    return user;
  },

  updateUser: async (user: User): Promise<void> => {
    // Null for a guest and in mock mode. A client that cannot load counts as
    // offline, so the local save below still happens.
    const supabase = user.role !== 'guest' ? await getSupabase().catch(() => null) : null;
    if (supabase) {
      const { data } = await supabase.auth.getUser();
      if (data.user) {
        await supabase
          .from('profiles')
          .update({
            display_name: user.displayName,
            preferences: user.preferences,
            stats: user.stats,
          })
          .eq('id', data.user.id);
      }
    } else if (user.role !== 'guest') {
      if (!(await saveUserProfile(user))) warnProfileNotPersisted();
    }
    safeSetItem(STORAGE_KEYS.AUTH_USER, user);
  },
};
