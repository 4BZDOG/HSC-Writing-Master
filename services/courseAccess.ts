/**
 * Course unlocks, the client side (projectDocs/course-unlocks.md, "Client").
 *
 * A plan says how much a student can do; an unlock says which courses they can be
 * marked in. This module answers two questions for the screens: is this course
 * locked for this viewer, and what do they already hold. The server enforces
 * (api/gemini.ts answers 402 course_locked); nothing here is a security gate.
 *
 * Off by default. With VITE_COURSE_UNLOCKS_ENABLED unset, every function here
 * answers "open", loads nothing and makes no request, so the app behaves exactly
 * as it did before this file existed.
 *
 * Everything reads the environment lazily, at call time, as planPolicy.ts does,
 * so a test (or a deployment that rebuilds) sees the current value.
 */
import { canCurateContent } from '../utils/permissions';
import type { User } from '../types';
import { getUserPlan, postBillingJson, checkoutReturnUrl, type Plan } from './entitlements';
import { PLAN_ORDER } from './planPolicy';
import { getSupabase } from './supabaseClient';
import {
  activeDemoUnlocks,
  courseUnlocksDemoMode,
  getDemoState,
  subscribeDemoState,
} from './courseUnlockDemo';

/** Plans that include every course when the deployment does not say otherwise. */
export const DEFAULT_COURSE_UNLOCK_INCLUDED_PLANS: readonly Plan[] = ['school'];

/** The server's machine codes for a refused checkout (api/course-unlock-checkout). */
export const COURSE_UNLOCK_CODE = {
  unlocksDisabled: 'course_unlocks_disabled',
  courseIncluded: 'course_included',
  alreadyUnlocked: 'course_already_unlocked',
  /** Not the server's: the test site's checkout, which charges nothing (courseUnlockDemo.ts). */
  testCheckout: 'test_checkout',
} as const;

/** The evaluation refusal the server sends for a locked course (402). */
export const COURSE_LOCKED_CODE = 'course_locked';

/**
 * The rule that decided a course's access, in the order the policy checks them.
 * Named so a test can pin each rule, and so a caller can tell "open by plan"
 * from "bought" without re-deriving either.
 */
export type CourseAccessReason =
  | 'disabled'
  | 'staff'
  | 'included-plan'
  | 'free-course'
  | 'catalogue-free'
  | 'owned'
  | 'locked';

const rawEnv = (): Record<string, string | undefined> => {
  try {
    return {
      VITE_COURSE_UNLOCKS_ENABLED: import.meta.env?.VITE_COURSE_UNLOCKS_ENABLED,
      VITE_COURSE_UNLOCK_INCLUDED_PLANS: import.meta.env?.VITE_COURSE_UNLOCK_INCLUDED_PLANS,
      VITE_COURSE_UNLOCK_FREE_COURSES: import.meta.env?.VITE_COURSE_UNLOCK_FREE_COURSES,
    };
  } catch {
    return {};
  }
};

/** Comma-separated values, trimmed, with blanks dropped. */
export const parseCsvList = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

/**
 * Opt-IN. Only the literal `true` switches unlocks on, so a typo or an empty
 * variable leaves the app as it was.
 */
export const courseUnlocksEnabled = (): boolean =>
  rawEnv().VITE_COURSE_UNLOCKS_ENABLED?.trim().toLowerCase() === 'true' &&
  // On the test site the switch can be turned off per device, to test other things.
  (!courseUnlocksDemoMode() || getDemoState().settings.enabled);

/**
 * The test site: unlocks switched on by the build, with this browser's store
 * standing in for the server (courseUnlockDemo.ts). True even while the panel's
 * own switch has them off, so the switch can be turned back on.
 */
export const courseUnlocksTestSite = (): boolean =>
  rawEnv().VITE_COURSE_UNLOCKS_ENABLED?.trim().toLowerCase() === 'true' && courseUnlocksDemoMode();

/**
 * The plans that include every course. Unset takes the default (`school`); an
 * empty value means no plan is included, so everyone pays. Unknown plan names are
 * dropped with a warning, the same way planPolicy.ts treats a typo.
 */
export const courseUnlockIncludedPlans = (): Plan[] => {
  if (courseUnlocksDemoMode()) return [...getDemoState().settings.includedPlans];
  const raw = rawEnv().VITE_COURSE_UNLOCK_INCLUDED_PLANS;
  if (raw === undefined) return [...DEFAULT_COURSE_UNLOCK_INCLUDED_PLANS];
  const plans: Plan[] = [];
  for (const entry of parseCsvList(raw)) {
    if (PLAN_ORDER.includes(entry as Plan)) plans.push(entry as Plan);
    else console.warn(`[courseAccess] ignoring unrecognised included plan "${entry}"`);
  }
  return plans;
};

/** Courses that never need an unlock, by id. */
export const courseUnlockFreeCourses = (): string[] =>
  courseUnlocksDemoMode()
    ? [...getDemoState().settings.freeCourses]
    : parseCsvList(rawEnv().VITE_COURSE_UNLOCK_FREE_COURSES);

/**
 * The plan the course check uses. On the test site a demo account can be given another
 * plan for this check alone (courseUnlockDemo.ts), so every rule can be tried.
 */
const coursePlanOf = (user: User | null | undefined): Plan => {
  if (courseUnlocksDemoMode() && user) {
    const override = getDemoState().settings.planOverrides[user.username];
    if (override) return override;
  }
  return getUserPlan(user ?? null);
};

/**
 * Which rule decides this course for this viewer. The owned set is passed in, so
 * the caller decides where it came from; the catalogue's free courses are the
 * loaded cache (loadCourseCatalogue).
 *
 * Order matters and is the spec's order: switched off, staff, an included plan,
 * a free course (the deployment list, then the catalogue), a held unlock,
 * otherwise locked. The server's copy is api/_lib/courseAccess.ts.
 */
export const courseAccessReason = (
  courseId: string,
  user: User | null | undefined,
  owned: ReadonlySet<string>
): CourseAccessReason => {
  if (!courseUnlocksEnabled()) return 'disabled';
  if (user && canCurateContent(user.role)) return 'staff';
  if (courseUnlockIncludedPlans().includes(coursePlanOf(user))) return 'included-plan';
  if (courseUnlockFreeCourses().includes(courseId)) return 'free-course';
  if (getCatalogueFreeCourses().has(courseId)) return 'catalogue-free';
  if (owned.has(courseId)) return 'owned';
  return 'locked';
};

/** True when a student must buy this course before it can be marked. */
export const isCourseLocked = (
  courseId: string,
  user: User | null | undefined,
  owned: ReadonlySet<string>
): boolean => courseAccessReason(courseId, user, owned) === 'locked';

/**
 * Open without a purchase: by staff role, an included plan or the free list. A
 * held unlock is not "included" and switched-off unlocks are not either: this is
 * the question the checkout's 409 course_included answers.
 */
export const isCourseIncluded = (courseId: string, user: User | null | undefined): boolean => {
  const reason = courseAccessReason(courseId, user, new Set());
  return (
    reason === 'staff' ||
    reason === 'included-plan' ||
    reason === 'free-course' ||
    reason === 'catalogue-free'
  );
};

// ---------------------------------------------------------------------------
// Owned unlocks: loaded once per sign-in, cached in memory, observable.
// ---------------------------------------------------------------------------

const NONE: ReadonlySet<string> = new Set();
let owned: ReadonlySet<string> = NONE;
/** course_catalogue rows with unlock_required = false: free for everyone. */
let catalogueFree: ReadonlySet<string> = NONE;
/** Bumped on every change to either set, so a screen can re-render on either. */
let version = 0;
const listeners = new Set<() => void>();
/** The demo account whose unlocks are shown, on the test site. */
let demoViewer: string | null = null;
let demoSubscribed = false;
let inFlight: Promise<ReadonlySet<string>> | null = null;
/**
 * Bumped by every clear. A request that started before a clear (a sign-out, or
 * a second account) must not write its answer into the cache afterwards.
 */
let generation = 0;

const notify = (): void => {
  version += 1;
  listeners.forEach((listener) => listener());
};

const publish = (next: ReadonlySet<string>): void => {
  owned = next;
  notify();
};

/** The courses the catalogue makes free for everyone. Empty until loaded. */
export const getCatalogueFreeCourses = (): ReadonlySet<string> => catalogueFree;

/** Changes whenever the owned set or the catalogue changes. For useSyncExternalStore. */
export const getCourseUnlockVersion = (): number => version;

/** Reads the test site's store again: the viewer's unlocks and the catalogue. */
const refreshFromDemo = (): void => {
  const nextOwned = activeDemoUnlocks(demoViewer);
  const nextFree = new Set(getDemoState().catalogueFree);
  owned = nextOwned;
  catalogueFree = nextFree;
  notify();
};

const watchDemo = (): void => {
  if (demoSubscribed) return;
  demoSubscribed = true;
  subscribeDemoState(refreshFromDemo);
};

/** The course ids the signed-in viewer holds an unlock for. Empty when none is loaded. */
export const getOwnedCourseUnlocks = (): ReadonlySet<string> => owned;

/** Calls `listener` whenever the owned set changes. Returns the unsubscribe. */
export const subscribeOwnedCourseUnlocks = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Asks the server for the viewer's active unlocks (`my_course_unlocks()`), once,
 * sharing any request already in flight.
 *
 * With unlocks off it returns the empty set and makes no request. Without
 * Supabase (guest, mock mode) it does the same. A failed lookup keeps whatever is
 * already cached, so a network blip does not turn paid courses back to locked.
 * It never rejects.
 */
export const loadOwnedCourseUnlocks = (username?: string | null): Promise<ReadonlySet<string>> => {
  if (!courseUnlocksEnabled()) return Promise.resolve(NONE);
  if (courseUnlocksDemoMode()) {
    // The test site: this browser's store stands in for my_course_unlocks().
    if (username !== undefined) demoViewer = username;
    watchDemo();
    refreshFromDemo();
    return Promise.resolve(owned);
  }
  if (inFlight) return inFlight;

  const startedAt = generation;
  const request = (async (): Promise<ReadonlySet<string>> => {
    try {
      const client = await getSupabase();
      if (!client) return NONE;
      const { data, error } = await client.rpc('my_course_unlocks');
      if (startedAt !== generation) return owned;
      if (error || !Array.isArray(data)) return owned;
      const ids = new Set(data.filter((id): id is string => typeof id === 'string'));
      publish(ids);
      return ids;
    } catch {
      return owned;
    }
  })();
  inFlight = request;
  void request.finally(() => {
    if (inFlight === request) inFlight = null;
  });
  return request;
};

/**
 * Reads which courses the catalogue makes free (unlock_required = false), so the
 * picker does not show a lock on a course the server would mark. Without Supabase,
 * or with unlocks off, there is nothing to read. A failed read keeps what is cached:
 * the server still decides, and a course shown locked by mistake opens on Unlock
 * (409 course_included). Never rejects.
 */
export const loadCourseCatalogue = async (): Promise<ReadonlySet<string>> => {
  if (!courseUnlocksEnabled()) return NONE;
  if (courseUnlocksDemoMode()) {
    watchDemo();
    refreshFromDemo();
    return catalogueFree;
  }
  try {
    const client = await getSupabase();
    if (!client) return catalogueFree;
    const { data, error } = await client
      .from('course_catalogue')
      .select('course_id')
      .eq('unlock_required', false);
    if (error || !Array.isArray(data)) return catalogueFree;
    const ids = new Set(
      (data as { course_id?: unknown }[])
        .map((row) => row.course_id)
        .filter((id): id is string => typeof id === 'string')
    );
    catalogueFree = ids;
    notify();
    return ids;
  } catch {
    return catalogueFree;
  }
};

/** Forgets the cached unlocks. Called on sign-out and when the account changes. */
export const clearOwnedCourseUnlocks = (): void => {
  generation += 1;
  inFlight = null;
  demoViewer = null;
  if (owned.size > 0) publish(NONE);
};

// ---------------------------------------------------------------------------
// Buying.
// ---------------------------------------------------------------------------

export interface CourseUnlockCheckoutResult {
  /** The Stripe Checkout URL to send the viewer to, or null when refused. */
  url: string | null;
  /** The server's sentence for a refusal, or a fallback. */
  error: string | null;
  /** The machine code (COURSE_UNLOCK_CODE), when the server sent one. Never guessed from the status. */
  code: string | null;
  status: number | null;
}

/**
 * Starts a one-off checkout for a course. The server answers with a Checkout URL,
 * or a refusal with a code. The return URL is the app's root; the server appends
 * the `#/course-unlocked` route (see parseCourseUnlockReturn).
 */
export const startCourseUnlockCheckout = async (
  courseId: string,
  user?: User | null
): Promise<CourseUnlockCheckoutResult> => {
  if (courseUnlocksDemoMode()) {
    // The test site has no server: answer as /api/course-unlock-checkout would, and
    // hand over to the test checkout in the dialog instead of a Stripe URL. Reads the
    // store itself, as the server reads the table, not this page's cache.
    const reason = courseAccessReason(courseId, user, activeDemoUnlocks(user?.username));
    if (reason === 'disabled') {
      return {
        url: null,
        error: 'Course unlocks are not available on this site.',
        code: COURSE_UNLOCK_CODE.unlocksDisabled,
        status: 404,
      };
    }
    if (reason === 'owned') {
      return {
        url: null,
        error: 'You have already unlocked this course.',
        code: COURSE_UNLOCK_CODE.alreadyUnlocked,
        status: 409,
      };
    }
    if (reason !== 'locked') {
      return {
        url: null,
        error: 'This course is already included in your plan, so there is nothing to unlock.',
        code: COURSE_UNLOCK_CODE.courseIncluded,
        status: 409,
      };
    }
    return { url: null, error: null, code: COURSE_UNLOCK_CODE.testCheckout, status: 200 };
  }
  const { data, error, status, code } = await postBillingJson<{ url?: string }>(
    '/api/course-unlock-checkout',
    { courseId, returnUrl: checkoutReturnUrl() },
    'Could not start checkout. Please try again.'
  );
  if (!data?.url) {
    return {
      url: null,
      error: error ?? 'Could not start checkout. Please try again.',
      code,
      status,
    };
  }
  return { url: data.url, error: null, code: null, status };
};

// ---------------------------------------------------------------------------
// Returning from checkout.
// ---------------------------------------------------------------------------

/** What the `#/course-unlocked` return route carries. */
export interface CourseUnlockReturn {
  /** The course the viewer bought, or null when the link did not name one. */
  courseId: string | null;
  /**
   * The server's mock return, sent when Stripe is not set up: no payment was taken
   * and no unlock was recorded, so there is nothing to wait for.
   */
  test: boolean;
}

const COURSE_ID_PATTERN = /^[A-Za-z0-9_.-]{1,200}$/;

/**
 * Reads the `#/course-unlocked?course=<id>` return route from a location hash.
 * Null for any other hash. A course id that is not shaped like one is dropped
 * rather than echoed into a toast.
 */
export const parseCourseUnlockReturn = (hash: string): CourseUnlockReturn | null => {
  // `course-unlock-test` is the return when Stripe is not configured (the mock URL).
  // Nothing was charged or recorded on it, so it is flagged and not waited on.
  const match = /^#\/course-unlock(ed|-test)(?:\?(.*))?$/.exec(hash);
  if (!match) return null;
  const raw = new URLSearchParams(match[2] ?? '').get('course');
  return {
    courseId: raw && COURSE_ID_PATTERN.test(raw) ? raw : null,
    test: match[1] === '-test',
  };
};
