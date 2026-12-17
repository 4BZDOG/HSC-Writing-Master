/**
 * Course unlocks, test-site mode (projectDocs/course-unlocks.md, "Test site").
 *
 * The GitHub Pages build has no server and no Supabase, so nothing can be bought or
 * recorded there. With `VITE_COURSE_UNLOCKS_DEMO=true` on a build with no Supabase,
 * this module stands in for both: it keeps the knobs, the catalogue and the unlock
 * rows in this browser's localStorage, and the unlock dialog runs a test checkout
 * that charges nothing. Everything here is per device and can be reset.
 *
 * It is never a gate: on a deployment with Supabase it is switched off, whatever the
 * flag says, and the server's copy of the policy is the one that enforces.
 */
import { isSupabaseConfigured } from './supabaseConfig';
import { PLAN_ORDER, type Plan } from './planPolicy';

const STORAGE_KEY = 'hsc-course-unlocks-demo-v1';

/** On only for a build that asks for it AND has no Supabase to ask instead. */
export const courseUnlocksDemoMode = (): boolean => {
  let flag: string | undefined;
  try {
    flag = import.meta.env?.VITE_COURSE_UNLOCKS_DEMO;
  } catch {
    flag = undefined;
  }
  return flag?.trim().toLowerCase() === 'true' && !isSupabaseConfigured;
};

export type DemoUnlockSource = 'purchase' | 'grant';

export interface DemoUnlockRow {
  id: string;
  /** The account's username, as the demo logins have it ('user', 'teacher', ...). */
  username: string;
  courseId: string;
  source: DemoUnlockSource;
  /** A made-up session id for a test purchase, as Stripe's would be. */
  sessionId: string | null;
  grantedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  /** Revoked by a (test) full refund rather than by an admin. */
  refunded: boolean;
}

export interface DemoSettings {
  /** The master switch, as COURSE_UNLOCKS_ENABLED is on a real deployment. */
  enabled: boolean;
  /** COURSE_UNLOCK_INCLUDED_PLANS. */
  includedPlans: Plan[];
  /** COURSE_UNLOCK_FREE_COURSES. */
  freeCourses: string[];
  /** COURSE_UNLOCK_DURATION_DAYS. Null: never expires. */
  durationDays: number | null;
  /** The price the test checkout shows, as /api/prices would send it. */
  priceAmount: number;
  /**
   * The plan the course check uses for a demo account, in place of the account's own.
   * Only the course check reads it; daily limits and features keep the real plan.
   */
  planOverrides: Record<string, Plan>;
}

export interface DemoState {
  settings: DemoSettings;
  /** course_catalogue.unlock_required = false, by course id. */
  catalogueFree: string[];
  rows: DemoUnlockRow[];
}

export const DEFAULT_DEMO_PRICE = 19;

const defaultState = (): DemoState => ({
  settings: {
    enabled: true,
    includedPlans: ['school'],
    freeCourses: [],
    // Never expires, as decided on 2026-12-17 (projectDocs/course-unlocks.md, "Decided").
    durationDays: null,
    priceAmount: DEFAULT_DEMO_PRICE,
    planOverrides: {},
  },
  catalogueFree: [],
  rows: [],
});

const asStringList = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];

const asPlans = (raw: unknown): Plan[] =>
  asStringList(raw).filter((p): p is Plan => PLAN_ORDER.includes(p as Plan));

/** Reads what is stored, keeping only what is well formed. A broken entry is the default. */
const read = (): DemoState => {
  const base = defaultState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<DemoState> | null;
    if (!parsed || typeof parsed !== 'object') return base;
    const s = (parsed.settings ?? {}) as Partial<DemoSettings>;
    const overrides: Record<string, Plan> = {};
    for (const [name, plan] of Object.entries(s.planOverrides ?? {})) {
      if (PLAN_ORDER.includes(plan as Plan)) overrides[name] = plan as Plan;
    }
    const days = s.durationDays;
    return {
      settings: {
        enabled: typeof s.enabled === 'boolean' ? s.enabled : base.settings.enabled,
        includedPlans: Array.isArray(s.includedPlans)
          ? asPlans(s.includedPlans)
          : base.settings.includedPlans,
        freeCourses: asStringList(s.freeCourses),
        durationDays:
          days === null
            ? null
            : typeof days === 'number' && Number.isInteger(days) && days > 0
              ? days
              : base.settings.durationDays,
        priceAmount:
          typeof s.priceAmount === 'number' && s.priceAmount > 0 && s.priceAmount < 10000
            ? s.priceAmount
            : base.settings.priceAmount,
        planOverrides: overrides,
      },
      catalogueFree: asStringList(parsed.catalogueFree),
      rows: Array.isArray(parsed.rows)
        ? parsed.rows.filter(
            (r): r is DemoUnlockRow =>
              !!r &&
              typeof r.id === 'string' &&
              typeof r.username === 'string' &&
              typeof r.courseId === 'string' &&
              (r.source === 'purchase' || r.source === 'grant') &&
              typeof r.grantedAt === 'string'
          )
        : [],
    };
  } catch {
    return base;
  }
};

let state: DemoState | null = null;
const listeners = new Set<() => void>();

export const getDemoState = (): DemoState => {
  if (!state) state = read();
  return state;
};

export const subscribeDemoState = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const commit = (next: DemoState): void => {
  state = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* private mode or full: kept in memory for this visit */
  }
  listeners.forEach((l) => l());
};

/** Forgets the cached copy, so the next read comes from storage. For tests. */
export const resetDemoCacheForTests = (): void => {
  state = null;
  listeners.clear();
};

export const updateDemoSettings = (patch: Partial<DemoSettings>): void => {
  const current = getDemoState();
  commit({ ...current, settings: { ...current.settings, ...patch } });
};

export const setDemoPlanOverride = (username: string, plan: Plan | null): void => {
  const overrides = { ...getDemoState().settings.planOverrides };
  if (plan) overrides[username] = plan;
  else delete overrides[username];
  updateDemoSettings({ planOverrides: overrides });
};

export const setDemoFreeCourse = (courseId: string, free: boolean): void => {
  const list = getDemoState().settings.freeCourses.filter((id) => id !== courseId);
  updateDemoSettings({ freeCourses: free ? [...list, courseId] : list });
};

export const setDemoCatalogueFree = (courseId: string, free: boolean): void => {
  const current = getDemoState();
  const list = current.catalogueFree.filter((id) => id !== courseId);
  commit({ ...current, catalogueFree: free ? [...list, courseId] : list });
};

/** The same test as my_course_unlocks(): not revoked, and not past expires_at. */
export const isDemoRowActive = (row: DemoUnlockRow, now: number = Date.now()): boolean =>
  !row.revokedAt && (!row.expiresAt || Date.parse(row.expiresAt) > now);

export const activeDemoUnlocks = (username: string | null | undefined): Set<string> => {
  if (!username) return new Set();
  return new Set(
    getDemoState()
      .rows.filter((r) => r.username === username && isDemoRowActive(r))
      .map((r) => r.courseId)
  );
};

const newId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const expiryFromSettings = (now: number): string | null => {
  const days = getDemoState().settings.durationDays;
  return days === null ? null : new Date(now + days * 24 * 60 * 60 * 1000).toISOString();
};

const addRow = (row: Omit<DemoUnlockRow, 'id'>): DemoUnlockRow => {
  const full = { ...row, id: newId() };
  const current = getDemoState();
  commit({ ...current, rows: [full, ...current.rows] });
  return full;
};

/** What the webhook records for a paid checkout, with the expiry the settings give. */
export const recordDemoPurchase = (username: string, courseId: string): DemoUnlockRow => {
  const now = Date.now();
  return addRow({
    username,
    courseId,
    source: 'purchase',
    sessionId: `cs_test_${newId().replace(/-/g, '').slice(0, 24)}`,
    grantedAt: new Date(now).toISOString(),
    expiresAt: expiryFromSettings(now),
    revokedAt: null,
    refunded: false,
  });
};

/** grant_course_unlock(): an unlock with no payment. Null expiry never expires. */
export const grantDemoUnlock = (
  username: string,
  courseId: string,
  expiresAt: string | null
): DemoUnlockRow =>
  addRow({
    username,
    courseId,
    source: 'grant',
    sessionId: null,
    grantedAt: new Date().toISOString(),
    expiresAt,
    revokedAt: null,
    refunded: false,
  });

const patchRows = (match: (r: DemoUnlockRow) => boolean, patch: Partial<DemoUnlockRow>) => {
  const current = getDemoState();
  let changed = 0;
  const rows = current.rows.map((r) => {
    if (!match(r)) return r;
    changed += 1;
    return { ...r, ...patch };
  });
  if (changed > 0) commit({ ...current, rows });
  return changed;
};

/** revoke_course_unlock(): every active unlock the account holds for the course. */
export const revokeDemoUnlock = (username: string, courseId: string): number =>
  patchRows((r) => r.username === username && r.courseId === courseId && !r.revokedAt, {
    revokedAt: new Date().toISOString(),
  });

/** charge.refunded, in full: revokes the one purchase it paid for. */
export const refundDemoPurchase = (rowId: string): number =>
  patchRows((r) => r.id === rowId && r.source === 'purchase' && !r.revokedAt, {
    revokedAt: new Date().toISOString(),
    refunded: true,
  });

/** Moves an unlock's expiry to now, to see what a lapsed unlock looks like. */
export const expireDemoUnlockNow = (rowId: string): number =>
  patchRows((r) => r.id === rowId && !r.revokedAt, {
    expiresAt: new Date(Date.now() - 1000).toISOString(),
  });

/** Puts every setting, the catalogue and the unlocks back to how the test site starts. */
export const resetDemoState = (): void => commit(defaultState());
