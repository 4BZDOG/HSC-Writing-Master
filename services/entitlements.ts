import { authService } from './authService';
import {
  featureMinPlan,
  featuresForPlan,
  freeTierLimits,
  monetisationEnabled,
  planUnlocks,
  type Plan,
  type PremiumFeatureKey,
} from './planPolicy';
import { dailyResetPhrase, dailyResetTime } from '../utils/dailyReset';
import { canUseAiGeneration } from '../utils/permissions';
import type { User } from '../types';
import type { UserRole } from '../types';
import { getSupabase } from './supabaseClient';
import { isPlusOnSale } from '../utils/plusSale';

const resolveUser = (user?: User | null): User | null =>
  user !== undefined ? user : authService.getCurrentUser();

const isAdmin = (user?: User | null): boolean => {
  const u = resolveUser(user);
  return u?.role === ('admin' as UserRole);
};

/**
 * Monetisation / entitlements — single source of truth.
 *
 * Three plans: free → plus → school. The free tier is generous enough to
 * hook students; Plus unlocks the full individual toolkit; School is an
 * institutional plan where an admin buys a pool of seats.
 *
 * Every gate in the UI reads from this file. A gated control stays VISIBLE
 * but renders in its locked style (amber + lock chip) and calls
 * `requestUpgrade()` instead of its real action; the UpgradeModal listens
 * for that event.
 *
 * Stripe integration points:
 *   - `getUserPlan()` resolves the plan from the Supabase profile's
 *     `stripe_plan` column (set by the Stripe webhook handler).
 *   - `api/stripe-webhook.ts` handles checkout.session.completed,
 *     customer.subscription.updated/deleted and patches the profile.
 *   - The checkout URL is built by `api/create-checkout.ts` which creates
 *     a Stripe Checkout Session server-side.
 *
 * Content-access tiers (soft gates):
 *   The free tier can browse all courses and topics, but deeper content
 *   (higher-tier questions, full marking feedback, sample answers) is
 *   progressively gated. This keeps the product discoverable — students
 *   see what they're missing — while reserving the full experience for
 *   paying users.
 */

/**
 * Plans, feature keys and the plan→feature policy itself now live in
 * `./planPolicy.ts`, which is where deployment overrides are applied. They are
 * re-exported here so every existing call site is unchanged, and so there is
 * still one obvious import for "everything about entitlements".
 */
export type { Plan, PremiumFeatureKey } from './planPolicy';
export {
  featureMinPlan,
  planUnlocks,
  PLAN_ORDER,
  planRank,
  /**
   * Whether this deployment charges for anything. A FUNCTION, not a constant:
   * `export const MONETISATION_ENABLED = monetisationEnabled()` calls an
   * imported function while this module initialises, which is the exact
   * pattern that once shipped a blank page (see the chunk-ordering note in
   * ./planLimits.ts) — and which `npm run check:eager-reads` exists to catch.
   */
  monetisationEnabled,
} from './planPolicy';

export const PLAN_LABELS: Record<Plan, string> = {
  free: 'Free',
  plus: 'Band 6 Plus',
  school: 'School',
};

/**
 * The plan names for a control with no room for the full one: the lock chips and the
 * header's upgrade button. Everything with room says PLAN_LABELS in full.
 */
export const PLAN_SHORT_LABELS: Record<Plan, string> = {
  free: 'Free',
  plus: 'Plus',
  school: 'School',
};

// ---------------------------------------------------------------------------
// Feature keys — the atomic units of gating
// ---------------------------------------------------------------------------

export interface PremiumFeatureMeta {
  title: string;
  blurb: string;
  perk: string;
}

/**
 * The gated feature set. Remove an entry and every lock for it disappears —
 * call sites only know the key.
 */
export const PREMIUM_FEATURES: Record<PremiumFeatureKey, PremiumFeatureMeta> = {
  pdfExport: {
    title: 'PDF Report Export',
    blurb: 'Download beautifully formatted marking reports to keep, print or share.',
    perk: 'Export marking feedback as polished PDF reports',
  },
  answerUpgrades: {
    title: 'AI Answer Upgrades',
    blurb: 'See your own words rewritten to the next band, so the path up is concrete.',
    // Not "unlimited": rewrites are AI calls, and every AI call draws on the
    // daily allowance the prompt states beside this list.
    perk: 'AI band-upgrade rewrites of your own answers',
  },
  aiContentStudio: {
    title: 'AI Content Studio',
    blurb:
      'Generate exam-style questions, model answers and marking rubrics on demand, calibrated ' +
      'against the latest real HSC papers in the course. ' +
      'Authoring tools are for teacher and admin accounts — a student account keeps ' +
      'its allowance for marking its own work.',
    // Says "for teachers" out loud. The plan unlocks the studio, but
    // `canUseAiGeneration` keeps it to staff roles, so a student reading this
    // list while deciding whether to buy Plus must not count it as something
    // they are about to get.
    perk: 'AI questions, rubrics and sample answers calibrated against real HSC papers (teacher accounts)',
  },
  advancedQuestions: {
    title: 'Advanced Questions',
    blurb: 'Tackle higher-band questions (Analyse, Evaluate, Discuss) that push you beyond recall.',
    perk: 'Full access to Band 4–6 questions (Analyse to Evaluate), including real past HSC questions',
  },
  fullFeedback: {
    title: 'Full Marking Feedback',
    blurb: 'Get criterion-by-criterion breakdowns, marker notes and improvement paths.',
    perk: 'Detailed criterion feedback, common errors and marker notes',
  },
  sampleAnswers: {
    title: 'Sample Answers',
    blurb:
      'Study model answers at every band level, including NESA’s own published full-mark answers, to see what markers really want.',
    perk: 'Sample answers across all bands, and NESA’s own full-mark answers',
  },
  outcomeBriefing: {
    title: 'Outcome Briefings',
    blurb:
      'Tap any syllabus outcome on a question and have it explained in that ' +
      'question’s terms — what the outcome is actually asking you to show, and ' +
      'where the marks for it sit.',
    perk: 'AI briefings on how each syllabus outcome applies to the question',
  },
  examMode: {
    title: 'Exam Simulation',
    blurb: 'Practise under real HSC conditions, timed and unassisted, with post-exam feedback.',
    perk: 'Timed HSC exam simulation mode with post-exam analysis',
  },
  cohortReports: {
    title: 'Class & School Reports',
    blurb:
      'Hand on a progress report for a whole class or school: every student’s marks, by verb ' +
      'and topic, as a PDF your head teacher or admin can read.',
    // Says who it is for. A student never reads this as something they will
    // get: the report is only offered to staff accounts, whatever the plan.
    perk: 'Class and school progress reports as PDFs, for teacher and admin accounts',
  },
  handwritingUpload: {
    title: 'Handwritten Answers',
    blurb:
      'Write your answer by hand, as you will in the exam, then drop in a photo or PDF of the page. ' +
      'It is turned into text, word for word, and marked like any typed answer.',
    perk: 'Upload a photo or PDF of a handwritten answer to have it transcribed and marked',
  },
};

// ---------------------------------------------------------------------------
// Free-tier content limits — what free users can access without paying
// ---------------------------------------------------------------------------

/**
 * The raw limit numbers are DEFINED in `./planLimits.ts` — a module with no
 * imports — and re-exported here so every existing call site is unchanged.
 * See that file for why the separation matters (a chunk-ordering crash).
 */
export {
  FREE_TIER_MAX_QUESTION_TIER,
  FREE_TIER_EVAL_LIMIT,
  FREE_TIER_MAX_SAMPLE_BAND,
  FREE_TIER_FEEDBACK_SUMMARY_ONLY,
  FREE_DAILY_AI_CALLS,
  PAID_DAILY_AI_CALLS,
} from './planLimits';

// ---------------------------------------------------------------------------
// Plan features — which features each plan unlocks
// ---------------------------------------------------------------------------

// The plan → feature matrix is derived from planPolicy's feature → minimum-plan
// map, so the two directions can never disagree and a deployment override is
// picked up by both.

// ---------------------------------------------------------------------------
// Plan resolution
// ---------------------------------------------------------------------------

/**
 * Resolve the caller's plan.
 *
 * Priority:
 *   1. Admins hold the most permissive plan, so nothing is locked for them.
 *   2. An explicit paid plan on the profile — written by the Stripe webhook,
 *      or by authService when the user's school holds a live seat licence.
 *   3. Teachers get `plus` as a staff perk.
 *   4. Everyone else is `free`.
 *
 * This is the DISPLAY side of the decision. The enforcing copy is
 * `caller_plan()` in Postgres (schema §17), which the AI proxy consults before
 * serving a paid feature; the two must keep the same order, and a test pins
 * them.
 *
 * The staff perk is what makes the AI Content Studio work: it is a Plus feature
 * (services/planPolicy.ts), so a teacher holds it without buying anything. Plan
 * is not the only gate on authoring — `canUseAiGeneration` keeps the studio to
 * staff whatever a student pays, and creating courses and topics is narrower
 * still (`canCreateCurriculum`, admin only).
 */
export const getUserPlan = (user?: User | null): Plan => {
  const u = user !== undefined ? user : authService.getCurrentUser();
  if (!u) return 'free';

  // Admins get the most permissive plan so every feature is unlocked.
  if (u.role === 'admin') return 'school';

  // Step 1: explicit plan on the profile (set by Stripe webhook or admin)
  const explicit = (u as User & { stripePlan?: Plan }).stripePlan;
  if (explicit && explicit in PLAN_LABELS) return explicit;

  // Step 2: school seat licence. Resolved at SIGN-IN rather than here —
  // authService stamps `stripePlan: 'school'` onto the profile when the user's
  // school has a live licence, so it arrives as an explicit plan in step 1.
  // The server mirrors this order in caller_plan() (schema §17).

  // Step 3: staff perk — teachers get Plus so content authoring works
  if (u.role === 'teacher') return 'plus';

  // Step 4: everyone else
  return 'free';
};

/**
 * The features a plan unlocks, in the display order of PREMIUM_FEATURES.
 * The upgrade prompt lists these rather than every key, so it never advertises
 * a perk the plan being sold does not carry. With the shipped policy every
 * feature is Plus, so the two lists coincide; a deployment that prices a gate
 * at School through PLAN_FEATURE_OVERRIDES is the case this protects.
 */
export const planFeatureKeys = (plan: Plan): PremiumFeatureKey[] => featuresForPlan(plan);

/**
 * The cheapest plan that unlocks a feature — what the upgrade prompt should
 * actually be selling. Without this the prompt offers Plus for every lock,
 * which is a dead end for a School-priced gate and for a user who already holds
 * Plus (teachers do, as a staff perk).
 */
export const lowestPlanForFeature = (feature: PremiumFeatureKey): Plan => featureMinPlan(feature);

/**
 * The full plan NAME to use in prose about a gated feature — "Band 6 Plus",
 * "School".
 *
 * The lock chips and the upgrade prompt already derive their label from the
 * feature key, but the sentences around them did not: a dozen tooltips and
 * overlay captions spelled "Band 6 Plus" out by hand. Two ways that goes wrong,
 * and neither needs a bug to be introduced — only a deployment to use a lever
 * the app already ships:
 *
 *   - `PLAN_FEATURE_OVERRIDES=sampleAnswers:school` moves one gate, and the
 *     chip beside the control says "School" while the tooltip on the same
 *     control still says "part of Band 6 Plus".
 *   - Renaming the plan in PLAN_LABELS renames it everywhere the label is read
 *     and nowhere it was typed.
 *
 * Call sites still name only the feature key, which is the whole point of the
 * policy layer.
 */
export const planLabelForFeature = (feature: PremiumFeatureKey): string =>
  PLAN_LABELS[lowestPlanForFeature(feature)];

/** True when the given feature should render in its locked state. */
export const isFeatureLocked = (feature: PremiumFeatureKey, user?: User | null): boolean => {
  if (!monetisationEnabled()) return false;
  if (isAdmin(user)) return false;
  if (!(feature in PREMIUM_FEATURES)) return false;
  return !planUnlocks(getUserPlan(user), feature);
};

/**
 * What a locked control should SAY and what it should OFFER, for one person.
 *
 * Every lock, chip, tooltip, overlay and prompt used to write its own sentence,
 * and the sentences disagreed with each other and with the button beside them:
 * a chip said "Plus" over a tooltip that said "Band 6 Plus", a button said
 * "See what Plus unlocks", and a teacher was offered an upgrade to a plan that
 * held nothing more than the one they had. This is the one answer. Surfaces read
 * it and do not word a lock themselves.
 *
 *  - `open`: nothing to say. Monetisation is off, the caller is an admin, or the
 *    plan already unlocks the feature.
 *  - `cause: 'role'`: the feature is for staff whatever the plan. The AI Content
 *    Studio is the one case. Never an upgrade button: paying would not help.
 *  - `cause: 'plan'`: the plan is too low. The CTA follows from WHO is asking:
 *      student, Plus feature      -> upgrade to Plus
 *      student, School feature    -> ask-admin (their school provides it; a
 *                                    student is never sold a School licence)
 *      teacher, School feature    -> buy-school when attached to a school that has
 *                                    no licence, otherwise ask-admin to be added
 *
 * A teacher is never offered Plus: the staff perk already holds it. A holder of
 * a personal Plus subscription is told that their Plus does not cover a School
 * feature, so they are not sent to buy what they already hold.
 *
 * Pure apart from reading the current user when none is passed.
 */
export type AccessAudience = 'student' | 'teacher' | 'admin' | 'parent';
export type AccessCta = 'upgrade' | 'buy-school' | 'ask-admin' | 'none';

export interface AccessDescription {
  state: 'open' | 'locked';
  cause: 'plan' | 'role' | null;
  /** The plan that would unlock the feature. Null when the lock is about the role. */
  planNeeded: Plan | null;
  planLabel: string | null;
  audience: AccessAudience;
  cta: AccessCta;
  /** Button text for `cta`. Empty when `cta` is 'none' or the state is open. */
  ctaLabel: string;
  /** One sentence, for a tooltip, an overlay or a prompt. Empty when open. */
  explanation: string;
}

/** Which access wording a role is shown. Exhaustive on `UserRole`. */
const ACCESS_AUDIENCE_FOR_ROLE: Record<UserRole, AccessAudience> = {
  admin: 'admin',
  teacher: 'teacher',
  user: 'student',
  guest: 'student',
  parent: 'parent',
};

// A signed-out caller (no user) is described as a student, as before.
const accessAudience = (user: User | null): AccessAudience =>
  user ? ACCESS_AUDIENCE_FOR_ROLE[user.role] : 'student';

const OPEN: Omit<AccessDescription, 'audience'> = {
  state: 'open',
  cause: null,
  planNeeded: null,
  planLabel: null,
  cta: 'none',
  ctaLabel: '',
  explanation: '',
};

export const describeAccess = (
  feature: PremiumFeatureKey,
  user?: User | null
): AccessDescription => {
  const u = resolveUser(user);
  const audience = accessAudience(u);
  const open: AccessDescription = { ...OPEN, audience };
  if (!monetisationEnabled()) return open;
  if (audience === 'admin') return open;
  if (!(feature in PREMIUM_FEATURES)) return open;

  const title = PREMIUM_FEATURES[feature].title;

  // The role comes before the plan. A student who pays for Plus still does not
  // author, so the studio's answer is never an upgrade.
  if (feature === 'aiContentStudio' && !canUseAiGeneration(u?.role ?? 'user')) {
    return {
      ...OPEN,
      state: 'locked',
      cause: 'role',
      audience,
      explanation: `${title} is for teacher and admin accounts.`,
    };
  }

  if (planUnlocks(getUserPlan(u), feature)) return open;

  // A parent holds no plan of their own. Plus is bought for a child, from the
  // guardian dashboard, so this is never an upgrade to offer the parent. A
  // School feature is not sold to a parent at all. Read as a role lock, so no
  // button is drawn; the sentence says where the plan does come from.
  if (audience === 'parent') {
    const parentPlan = lowestPlanForFeature(feature);
    return {
      ...OPEN,
      state: 'locked',
      cause: 'role',
      audience,
      explanation:
        parentPlan === 'school'
          ? `${title} is part of ${PLAN_LABELS.school}, which is sold to schools. Ask your child's school about access.`
          : `${title} is part of ${PLAN_LABELS.plus}. Buy it for your child from your parent or guardian dashboard.`,
    };
  }

  const planNeeded = lowestPlanForFeature(feature);
  const planLabel = PLAN_LABELS[planNeeded];
  const base = {
    state: 'locked' as const,
    cause: 'plan' as const,
    planNeeded,
    planLabel,
    audience,
  };

  if (planNeeded !== 'school') {
    // Plus is never held back from a teacher, who holds it as a perk. So this
    // branch is a student, or a guest, who is offered the upgrade.
    return {
      ...base,
      cta: 'upgrade',
      ctaLabel: isPlusOnSale() ? `Upgrade to ${planLabel}` : 'Coming soon',
      explanation: `${planLabel} includes ${title}.`,
    };
  }

  if (audience === 'student') {
    return {
      ...base,
      cta: 'ask-admin',
      ctaLabel: 'Ask your school about access',
      explanation:
        `${PLAN_LABELS.school} includes ${title}. Your school provides it through a licence, ` +
        'so ask your teacher or administrator.',
    };
  }

  // Teacher: a School feature, and the plan they hold is Plus at most.
  const ownPlus =
    u?.stripePlan === 'plus' ? ` Your own ${PLAN_LABELS.plus} plan does not include it.` : '';
  if (u?.schoolId) {
    return {
      ...base,
      cta: 'buy-school',
      ctaLabel: `Get a ${PLAN_LABELS.school} licence`,
      explanation:
        `${PLAN_LABELS.school} includes ${title}. One licence covers everyone at ` +
        `${u.schoolName ?? 'your school'}.${ownPlus}`,
    };
  }
  return {
    ...base,
    cta: 'ask-admin',
    ctaLabel: 'Ask an admin to add you to your school',
    explanation:
      `${PLAN_LABELS.school} includes ${title}. A school licence covers everyone in the school, ` +
      `so ask an admin to add you to your school.${ownPlus}`,
  };
};

// ---------------------------------------------------------------------------
// Content-access helpers (soft gates for the free tier)
// ---------------------------------------------------------------------------

/**
 * True when the free tier should block a question of this command-term tier.
 * Tiers 1–3 (Identify → Apply) are free; 4–6 (Analyse → Evaluate) are Plus.
 */
export const isQuestionTierLocked = (tier: number, user?: User | null): boolean => {
  if (!monetisationEnabled()) return false;
  if (isAdmin(user)) return false;
  if (getUserPlan(user) !== 'free') return false;
  return tier > freeTierLimits().maxQuestionTier;
};

/**
 * True when the free tier should blur/hide a sample answer at this band.
 * Bands 1–3 are free; higher bands are Plus.
 */
export const isSampleAnswerLocked = (band: number, user?: User | null): boolean => {
  if (!monetisationEnabled()) return false;
  if (isAdmin(user)) return false;
  if (getUserPlan(user) !== 'free') return false;
  return band > freeTierLimits().maxSampleBand;
};

/**
 * True when the free tier should show only the summary feedback, not the
 * full criterion-by-criterion breakdown.
 */
export const isFeedbackLocked = (user?: User | null): boolean => {
  if (!monetisationEnabled()) return false;
  if (isAdmin(user)) return false;
  if (getUserPlan(user) !== 'free') return false;
  return freeTierLimits().summaryFeedbackOnly;
};

// ---------------------------------------------------------------------------
// Evaluation count gate (daily)
// ---------------------------------------------------------------------------

// The AUTHORITATIVE counter lives in Postgres: consume_evaluation() (schema
// §14) is spent by the AI proxy on every marking call, so clearing site data
// no longer resets the free tier's daily allowance. What follows is a local
// MIRROR of that count, kept so the UI can say "3 of 5 left" and stop an
// evaluation before the round trip — never as the enforcement point. When the
// server refuses, syncFreeEvalCount() reconciles this copy with the truth.
//
// Keyed PER USER: on a shared computer (school library) two accounts must
// not share — or drain — one 5-eval pool. The legacy un-keyed entries are
// simply ignored; the counter restarts per account, which at worst grants
// one extra free day.
const EVAL_COUNT_KEY = 'ws:free-eval-count';
const EVAL_DATE_KEY = 'ws:free-eval-date';
// The limit the SERVER last reported. `free_evaluation_limit()` is an
// admin-adjustable setting in Postgres (schema §14), so the number shipped in
// this bundle is only a starting guess — once the server has told us what it
// is actually enforcing, that wins for the rest of the day.
const EVAL_LIMIT_KEY = 'ws:free-eval-limit';

const evalKeySuffix = (): string => {
  const username = authService.getCurrentUser()?.username;
  return username ? `:${username}` : '';
};

const todayDateStr = (): string => new Date().toISOString().slice(0, 10);

const readDailyEvalCount = (): number => {
  try {
    const suffix = evalKeySuffix();
    const storedDate = localStorage.getItem(EVAL_DATE_KEY + suffix);
    if (storedDate !== todayDateStr()) return 0;
    return parseInt(localStorage.getItem(EVAL_COUNT_KEY + suffix) ?? '0', 10);
  } catch {
    return 0;
  }
};

/**
 * The daily allowance to display and pre-check against: the server's own
 * figure when it has told us one today, otherwise this deployment's default.
 */
const effectiveEvalLimit = (): number => {
  try {
    const suffix = evalKeySuffix();
    if (localStorage.getItem(EVAL_DATE_KEY + suffix) === todayDateStr()) {
      const stored = parseInt(localStorage.getItem(EVAL_LIMIT_KEY + suffix) ?? '', 10);
      if (Number.isFinite(stored) && stored >= 0) return stored;
    }
  } catch {
    /* localStorage unavailable — fall back to the shipped default */
  }
  return freeTierLimits().evalLimit;
};

/** This deployment's free daily evaluation allowance, as the UI should state it. */
export const freeEvalLimit = (): number => effectiveEvalLimit();

/**
 * The one sentence the app uses when the daily marking allowance runs out.
 *
 * There are two places that moment can be caught — the client's own pre-check
 * (App.handleEvaluate) and the proxy's 402 (useGemini's EvaluationLimitError) —
 * and they were saying different things. The server's sentence is correct but
 * it cannot name a reset time (it does not know the caller's timezone) and it
 * spells the plan out as a literal, so a student who hit the limit on a second
 * device read a different, vaguer message than the one they got on the first.
 *
 * A FUNCTION, evaluated at call time: it reads the live allowance (which an
 * admin can change without a deploy, and which the server corrects on a
 * refusal) and the reader's own clock.
 */
export const evalLimitMessage = (): string =>
  `You've used all ${freeEvalLimit()} free markings for today — your next one is at ` +
  `${dailyResetPhrase()}. ${PLAN_LABELS.plus} removes the limit.`;

/**
 * What the free plan holds, in figures, for the profile's plan card. It used to say
 * "Limited daily evaluations and basic features", which tells a student nothing
 * they can plan around. Read at call time from the live allowance and this
 * deployment's free-tier limits, so an override or an admin's change shows here.
 */
export const freePlanSummary = (): string => {
  const limits = freeTierLimits();
  const feedback = limits.summaryFeedbackOnly
    ? 'the summary and band for each'
    : 'the full feedback for each';
  return (
    `${freeEvalLimit()} marked answers a day, with ${feedback}; the count resets at ` +
    `${dailyResetTime()}. Questions up to tier ${limits.maxQuestionTier} of 6, and sample ` +
    `answers up to Band ${limits.maxSampleBand}. Free has no end date.`
  );
};

// ---------------------------------------------------------------------------
// Change notification
// ---------------------------------------------------------------------------

/**
 * The count lives in localStorage, which React cannot observe. Every writer
 * below announces itself so a component showing "3 of 5 left" updates when the
 * number actually moves — after a marking run, after the server corrects us on
 * a refusal, and after the sign-in reconciliation.
 *
 * Without this the display could only be refreshed by something else happening
 * to re-render, which is how the counter came to be keyed on `evaluationResult`
 * and went stale the moment the reconciliation ran.
 */
const evalCountListeners = new Set<() => void>();

const notifyEvalCount = (): void => {
  evalCountListeners.forEach((listener) => listener());
};

/** Subscribe to changes in the local free-evaluation mirror. */
export const subscribeEvalCount = (listener: () => void): (() => void) => {
  evalCountListeners.add(listener);
  // The count also moves with nobody writing it: the day turns over at midnight UTC, which is
  // 10 or 11 in the morning in New South Wales, in the middle of a lesson. React compares the
  // figure and draws nothing unless it changed.
  const dayCheck = setInterval(listener, 60_000);
  return () => {
    clearInterval(dayCheck);
    evalCountListeners.delete(listener);
  };
};

/** Record one evaluation use. Call after a successful evaluation. */
export const recordEvaluation = (): void => {
  try {
    const suffix = evalKeySuffix();
    const today = todayDateStr();
    if (localStorage.getItem(EVAL_DATE_KEY + suffix) !== today) {
      localStorage.setItem(EVAL_DATE_KEY + suffix, today);
      localStorage.setItem(EVAL_COUNT_KEY + suffix, '1');
    } else {
      const count = readDailyEvalCount();
      localStorage.setItem(EVAL_COUNT_KEY + suffix, String(count + 1));
    }
  } catch {
    /* localStorage unavailable — fail open */
  }
  notifyEvalCount();
};

/**
 * Reconcile the local mirror with the server's authoritative count — called
 * when the proxy refuses an evaluation (402). Without this the UI would keep
 * offering evaluations the server will keep refusing.
 */
export const syncFreeEvalCount = (used: number, limit?: number): void => {
  if (!Number.isFinite(used) || used < 0) return;
  try {
    const suffix = evalKeySuffix();
    localStorage.setItem(EVAL_DATE_KEY + suffix, todayDateStr());
    localStorage.setItem(EVAL_COUNT_KEY + suffix, String(Math.trunc(used)));
    // `limit: -1` means "not metered at all" (staff or a paid plan) and is not
    // a number to display; anything else is the server's live setting.
    if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 0) {
      localStorage.setItem(EVAL_LIMIT_KEY + suffix, String(Math.trunc(limit)));
    }
  } catch {
    /* localStorage unavailable — the server gate still holds */
  }
  notifyEvalCount();
};

/**
 * Pull the server's authoritative count into the local mirror WITHOUT
 * spending anything (`get_evaluation_status()`, schema §14).
 *
 * Until this existed the mirror only ever self-corrected on a refusal, so the
 * two disagreed exactly when it mattered most: a fresh browser, a second
 * device, or cleared site data all reset the display to a full allowance the
 * server had already spent. The student wrote an answer, waited out the
 * marking call, and was refused — the paywall arriving as a failure at the end
 * rather than a number at the start.
 *
 * Best-effort and silent. No Supabase (mock mode), a database that predates
 * §14, or a transient failure all leave the mirror as it was; the server gate
 * is what actually holds, and this is only what the UI says about it.
 */
export const refreshFreeEvalCount = async (): Promise<void> => {
  try {
    const supabase = await getSupabase();
    if (!supabase) return;
    const { data, error } = await supabase.rpc('get_evaluation_status');
    if (error || !data || typeof data !== 'object') return;
    const status = data as { used?: unknown; limit?: unknown; unlimited?: unknown };
    if (typeof status.used !== 'number') return;
    // `limit: -1` means "not metered at all" — syncFreeEvalCount already
    // declines to store a negative limit, so the shipped default keeps being
    // displayed for anyone who is somehow shown a count at all.
    syncFreeEvalCount(status.used, typeof status.limit === 'number' ? status.limit : undefined);
  } catch {
    /* RPC missing or Supabase unreachable — the mirror stays as it was */
  }
};

/** True when the free tier's daily evaluation limit has been reached. */
export const isEvalLimitReached = (user?: User | null): boolean => {
  if (!monetisationEnabled()) return false;
  if (isAdmin(user)) return false;
  if (getUserPlan(user) !== 'free') return false;
  return readDailyEvalCount() >= effectiveEvalLimit();
};

/** Remaining free evaluations today. */
export const freeEvalsRemaining = (user?: User | null): number => {
  if (!monetisationEnabled()) return Infinity;
  if (isAdmin(user)) return Infinity;
  if (getUserPlan(user) !== 'free') return Infinity;
  return Math.max(0, effectiveEvalLimit() - readDailyEvalCount());
};

// ---------------------------------------------------------------------------
// Stripe integration helpers
// ---------------------------------------------------------------------------

export const STRIPE_PRICE_IDS = {
  plus_monthly: import.meta.env.VITE_STRIPE_PLUS_MONTHLY_PRICE_ID ?? '',
  plus_yearly: import.meta.env.VITE_STRIPE_PLUS_YEARLY_PRICE_ID ?? '',
  /** Per-seat school licence price. Unset = school sales stay enquiry-only. */
  school: import.meta.env.VITE_STRIPE_SCHOOL_PRICE_ID ?? '',
} as const;

/** Bounds for the school licence seat picker (also clamped server-side). */
export const SCHOOL_SEAT_LIMITS = { min: 5, max: 1000, default: 30 } as const;

/**
 * Display prices for the upgrade prompt. These are PRESENTATION strings only —
 * the amount actually charged always comes from the Stripe Price object — so
 * they MUST be kept in sync with the configured price IDs above. Overridable
 * per deployment via env so a price change doesn't need a code release.
 */
export const PLAN_PRICING = {
  // A$12.99 / A$99 / A$15 since October 2026 (were A$7.99 / A$59 / A$4): the
  // prices projectDocs/cost-model.md shows cover the AI a plan uses. They are the
  // fallback; the screens show Stripe's own amounts once /api/prices answers.
  monthly: import.meta.env.VITE_PLUS_MONTHLY_PRICE_DISPLAY ?? 'A$12.99',
  yearly: import.meta.env.VITE_PLUS_YEARLY_PRICE_DISPLAY ?? 'A$99',
  /**
   * The operator's own saving line. Unset, the screens work it out from the two
   * prices (services/livePrices.ts), so this default is only what they fall back
   * to if a display price is not a plain figure.
   */
  yearlyNote: import.meta.env.VITE_PLUS_YEARLY_NOTE ?? '',
  /** Per-seat, per-year display string for the school licence. */
  schoolSeat: import.meta.env.VITE_SCHOOL_SEAT_PRICE_DISPLAY ?? 'A$15',
} as const;

/**
 * Pure reading of the invoicing switch. A School licence can be invoiced
 * against a purchase order only where a School price exists and the switch is
 * not set to `false` (the default is on). Split out so the rule can be tested
 * without touching the build-time environment.
 */
export const invoicedSchoolLicencesOn = (
  schoolPriceId: string,
  flag: string | undefined
): boolean => !!schoolPriceId && flag !== 'false';

/**
 * Whether this deployment offers School by invoice (purchase order) as well as
 * by card. Read at call time. The server's own switch is `SCHOOL_INVOICE_ENABLED`
 * (api/_lib/schoolLicence.ts), which falls back to this same `VITE_` name, so one
 * variable drives both halves when it is set in the build.
 */
export const schoolInvoicingEnabled = (): boolean =>
  invoicedSchoolLicencesOn(STRIPE_PRICE_IDS.school, import.meta.env.VITE_SCHOOL_INVOICE_ENABLED);

/** Contact for school/faculty licensing enquiries (shown in the upgrade prompt). */
export const SCHOOL_CONTACT_EMAIL: string = import.meta.env.VITE_SCHOOL_CONTACT_EMAIL ?? '';

const getAuthHeaders = async (): Promise<Record<string, string>> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const supabase = await getSupabase();
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    /* Supabase not configured — send unauthenticated */
  }
  return headers;
};

const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';

// Where Stripe should send the browser back to. Includes the Vite base path
// because on sub-path hosting (e.g. GitHub Pages at /<repo>/) the server can't
// recover it from the Origin header — an origin-only redirect 404s.
export const checkoutReturnUrl = (): string =>
  `${window.location.origin}${import.meta.env.BASE_URL ?? '/'}`;

/**
 * Result of a billing request. The server's own message is carried through on
 * failure — "Please sign in", "No billing account found" and "no plans
 * available" are all actionable, and collapsing them into one generic string
 * leaves the user with nothing to act on.
 */
export interface BillingUrlResult {
  url: string | null;
  error: string | null;
  /**
   * The machine code the server sent with a refusal, when it sent one. The
   * sentence in `error` is for a person; the code is for the client, which must
   * not guess from a status alone. See the BILLING_CODE constants below.
   */
  code: string | null;
  /**
   * The HTTP status the endpoint answered with, so a caller can tell the
   * refusals apart rather than just printing the sentence.
   *
   * 409 is the one that matters to the UI: `create-checkout` refuses a second
   * concurrent subscription and tells the user to "Manage subscription" — a
   * button that lives in the profile, not in the prompt they are standing in.
   * With the status, the prompt can put the billing portal in front of them
   * instead of naming a control they now have to go and find.
   *
   * Null when the request never reached the server (offline, DNS, CORS).
   */
  status: number | null;
}

/**
 * A signed POST to a billing endpoint, returning the parsed body whatever its
 * shape. `data` is null when the request failed or the body was not an object.
 * `error` is the server's own sentence when it sent one, otherwise the
 * fallback, so a caller can show it without deciding which it has.
 *
 * Shared by the Checkout and portal calls below and by the invoice-request
 * service, so the auth header, the base URL and the sentence-carrying failure
 * are the same everywhere.
 */
export interface BillingPostResult<T> {
  data: (T & { error?: string }) | null;
  error: string | null;
  status: number | null;
  /** The server's machine code for a refusal (see BILLING_CODE), when it sent one. */
  code?: string | null;
}

export const postBillingJson = async <T extends object>(
  path: string,
  body: Record<string, unknown>,
  fallbackError: string
): Promise<BillingPostResult<T>> => {
  try {
    const res = await fetch(`${apiBase}${path}`, {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as
      | (T & {
          error?: string;
          code?: string;
        })
      | null;
    const ok = res.ok && !!data;
    return {
      data: ok ? data : null,
      error: ok ? null : data?.error || fallbackError,
      status: res.status,
      // The machine code the server sent with a refusal, when it sent one.
      code: ok || typeof data?.code !== 'string' ? null : data.code,
    };
  } catch {
    return { data: null, error: fallbackError, status: null, code: null };
  }
};

const postBilling = async (
  path: string,
  body: Record<string, unknown>,
  fallbackError: string
): Promise<BillingUrlResult> => {
  const { data, error, status, code } = await postBillingJson<{ url?: string }>(
    path,
    body,
    fallbackError
  );
  if (!data?.url) {
    return { url: null, error: error || data?.error || fallbackError, status, code: code ?? null };
  }
  return { url: data.url, error: null, status, code: null };
};

/** The status `create-checkout` uses to refuse a second concurrent subscription. */
export const ALREADY_SUBSCRIBED_STATUS = 409;

/**
 * The refusals a billing request can carry as a `code` (api/create-checkout.ts).
 * A 409 is not always "already subscribed": `school_licence_held` means someone
 * else at the school bought the licence, and the portal would 404 for the caller
 * because the portal belongs to the purchaser. Only a 409 with NO code keeps the
 * "Manage subscription" route.
 */
export const BILLING_CODE = {
  schoolLicenceHeld: 'school_licence_held',
  schoolRoleRequired: 'school_role_required',
  accountLookupFailed: 'account_lookup_failed',
  /** A purchase is still settling, so there is nothing new to buy yet. Not "already subscribed". */
  purchasePending: 'purchase_pending',
  /** The same checkout is being created in another request. Retry shortly. */
  checkoutStarting: 'checkout_starting',
} as const;

/**
 * Request a Stripe Checkout session from the server. Returns the URL to
 * redirect the user to. In test mode (Stripe unconfigured on server) the
 * endpoint returns a fake URL so the client redirect logic still works.
 */
export const createCheckoutUrl = async (
  priceId: string,
  seats?: number
): Promise<BillingUrlResult> =>
  postBilling(
    '/api/create-checkout',
    {
      priceId,
      returnUrl: checkoutReturnUrl(),
      ...(seats && seats > 1 ? { seats } : {}),
    },
    'Could not start checkout. Please try again.'
  );

/**
 * Billing health for the signed-in user, read from their own subscriptions
 * row (RLS: "Users read own subscriptions"). Returns non-null only when the
 * newest subscription is `past_due` — i.e. a charge failed and Stripe is
 * retrying. The webhook deliberately KEEPS the plan during this grace period
 * (see api/stripe-webhook.ts), so this is the client's only signal to prompt
 * the user to fix their payment method before retries run out.
 */
export interface BillingAlert {
  status: 'past_due';
  plan: string;
  currentPeriodEnd: string | null;
  /**
   * True when a parent or guardian pays for this plan. The card is theirs to
   * update, so the student is told to ask them rather than offered the portal.
   */
  paidByGuardian: boolean;
}

/**
 * The signed-in user's newest subscription row, as the client is allowed to
 * see it. `cancelAtPeriodEnd` is what stops the profile claiming a cancelled
 * subscription "renews" on the very date it actually ends.
 */
export interface BillingState {
  status: string;
  plan: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /**
   * True when a parent or guardian pays for this subscription (`payer_id` is
   * set and is not the account holder). The plan is theirs, but the billing is
   * the payer's, so the student is told who manages it instead of being offered
   * the portal. Optional: rows read before `payer_id` existed have no answer.
   */
  paidByGuardian?: boolean;
}

/**
 * The outcome of looking a subscription up, with "there isn't one" kept
 * distinct from "I couldn't tell".
 *
 * `fetchBillingState` collapses both into null, which is fine for the
 * past-due banner (no data, no banner) but not for deciding whether to offer
 * the billing portal: a transient Supabase failure would then be read as "this
 * user holds their plan through a perk", and a real paying customer would be
 * told there is nothing to manage and shown no way to reach Stripe.
 *
 *   found   — the caller has their own subscription row.
 *   none    — asked and answered: there is no subscription for this caller.
 *             Includes mock mode and a caller with no Supabase session, where
 *             a subscription cannot exist at all.
 *   unknown — the question could not be put. Callers must not treat this as
 *             either answer.
 */
export type BillingLookup =
  | { status: 'found'; state: BillingState }
  | { status: 'none' }
  | { status: 'unknown' };

/**
 * Is this error a column the database does not have? PostgREST reports a
 * missing column as 42703 (Postgres) or PGRST204 (its schema cache), and the
 * message names the column. Used to read a row from a schema that predates a
 * column, rather than failing the whole read.
 */
export const isMissingColumnError = (
  error: { code?: string; message?: string } | null | undefined,
  column: string
): boolean => {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  const message = (error.message ?? '').toLowerCase();
  return message.includes(column.toLowerCase()) && /does not exist|could not find/.test(message);
};

export const fetchBillingLookup = async (): Promise<BillingLookup> => {
  try {
    const supabase = await getSupabase();
    // No billing backend at all: nobody can hold a subscription, which is an
    // answer rather than a failure.
    if (!supabase) return { status: 'none' };
    // Scope to the signed-in user explicitly. RLS already limits ordinary
    // users to their own row, but admins can read ALL subscriptions — without
    // this filter an admin sees a stranger's failed payment as their own.
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData.session?.user?.id;
    if (!userId) return { status: 'none' };
    // The select is a runtime string (the column list may lack payer_id), so its
    // row is read as a plain record rather than typed by the client's generics.
    type BillingRow = Record<string, unknown> | null;
    const readRow = async (
      columns: string
    ): Promise<{ data: BillingRow; error: { code?: string; message?: string } | null }> => {
      const res = await supabase
        .from('subscriptions')
        .select(columns)
        .eq('user_id', userId)
        .order('current_period_end', { ascending: false })
        .limit(1)
        .maybeSingle();
      return { data: res.data as unknown as BillingRow, error: res.error };
    };
    const BILLING_COLUMNS = 'status, plan, current_period_end, cancel_at_period_end';
    let { data, error } = await readRow(`${BILLING_COLUMNS}, payer_id`);
    // A database that predates `payer_id` fails the select above. Read the rest
    // of the row without it, so billing still answers, and say the payer is
    // unknown (taken as not someone else's).
    let payerColumnKnown = true;
    if (error && isMissingColumnError(error, 'payer_id')) {
      ({ data, error } = await readRow(BILLING_COLUMNS));
      payerColumnKnown = false;
    }
    // A query error is the one case we genuinely cannot answer. An empty
    // result is a real answer: this caller has no subscription.
    if (error) return { status: 'unknown' };
    if (!data) return { status: 'none' };
    const payerId = payerColumnKnown && typeof data.payer_id === 'string' ? data.payer_id : null;
    return {
      status: 'found',
      state: {
        status: typeof data.status === 'string' ? data.status : 'unknown',
        plan: typeof data.plan === 'string' ? data.plan : 'plus',
        currentPeriodEnd:
          typeof data.current_period_end === 'string' ? data.current_period_end : null,
        cancelAtPeriodEnd: data.cancel_at_period_end === true,
        paidByGuardian: payerId !== null && payerId !== userId,
      },
    };
  } catch {
    return { status: 'unknown' };
  }
};

export const fetchBillingState = async (): Promise<BillingState | null> => {
  const lookup = await fetchBillingLookup();
  return lookup.status === 'found' ? lookup.state : null;
};

export const fetchBillingAlert = async (): Promise<BillingAlert | null> => {
  const state = await fetchBillingState();
  if (!state || state.status !== 'past_due') return null;
  return {
    status: 'past_due',
    plan: state.plan,
    currentPeriodEnd: state.currentPeriodEnd,
    paidByGuardian: state.paidByGuardian === true,
  };
};

/**
 * Whose subscription the portal opens. `personal` is the caller's own (the
 * default). `school` is the licence their school holds, for staff at that school.
 */
export type PortalScope = 'personal' | 'school';

/**
 * Open the Stripe Billing Portal so the user can manage their subscription.
 * Returns the portal URL or null on failure. Only a `school` scope is sent: a
 * personal request keeps the body it has always had.
 */
export const createPortalUrl = async (scope: PortalScope = 'personal'): Promise<BillingUrlResult> =>
  postBilling(
    '/api/customer-portal',
    { returnUrl: checkoutReturnUrl(), ...(scope === 'school' ? { scope } : {}) },
    'Could not open the billing portal. Please try again shortly.'
  );

/**
 * The `session_id` Stripe appends to the success URL, or null when it is absent
 * or not shaped like a Checkout Session id. The server checks it again; this only
 * keeps a malformed value from being sent at all.
 */
export const checkoutSessionIdFrom = (params: URLSearchParams): string | null => {
  const id = params.get('session_id');
  return id && /^cs_[A-Za-z0-9_]{8,200}$/.test(id) ? id : null;
};

/**
 * What the checkout return learned from `/api/sync-checkout`. `active` means the
 * server has written the plan. `pending` means it has not, for whatever reason,
 * and the caller falls back to polling, exactly as it did before that endpoint
 * existed.
 */
export type CheckoutSyncResult = { status: 'active' } | { status: 'pending' };

/** Reads a sync-checkout answer. Only a 200 that says `active` confirms the purchase. */
export const parseCheckoutSync = (httpStatus: number | null, body: unknown): CheckoutSyncResult => {
  const status = (body as { status?: unknown } | null)?.status;
  return httpStatus === 200 && status === 'active' ? { status: 'active' } : { status: 'pending' };
};

/** How long the checkout return waits on the confirmation before it polls anyway. */
const CHECKOUT_SYNC_TIMEOUT_MS = 15_000;

/**
 * Asks the server to confirm the purchase behind `sessionId`. Never rejects: any
 * failure reads as pending, so the caller's poll still runs.
 */
export const syncCheckoutSession = async (sessionId: string): Promise<CheckoutSyncResult> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECKOUT_SYNC_TIMEOUT_MS);
  try {
    const res = await fetch(`${apiBase}/api/sync-checkout`, {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify({ sessionId }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    return parseCheckoutSync(res.status, data);
  } catch {
    return { status: 'pending' };
  } finally {
    clearTimeout(timer);
  }
};

/**
 * A staff member's view of their own school's seat licence (schema §13,
 * `my_school_seats()`). The seat count and the member count, and nothing about
 * who the members are.
 */
export interface MySchoolSeats {
  planStatus: string;
  planSeats: number;
  members: number;
  /**
   * Whether the caller bought this licence. Only the purchaser can open the
   * billing portal, because the portal is found through their own customer id.
   */
  purchaser: boolean;
}

/**
 * The caller's school seat picture, or null when there is nothing to show: no
 * school, a database that predates the function, or a transient failure. Never
 * throws; the over-seat notice treats null as "say nothing".
 */
export const fetchMySchoolSeats = async (): Promise<MySchoolSeats | null> => {
  try {
    const supabase = await getSupabase();
    if (!supabase) return null;
    const { data, error } = await supabase.rpc('my_school_seats');
    if (error || !data || typeof data !== 'object') return null;
    const row = data as Record<string, unknown>;
    if (typeof row.plan_seats !== 'number' || typeof row.members !== 'number') return null;
    return {
      planStatus: typeof row.plan_status === 'string' ? row.plan_status : 'none',
      planSeats: row.plan_seats,
      members: row.members,
      purchaser: row.purchaser === true,
    };
  } catch {
    return null;
  }
};

/** Event carrying the feature key a locked control was asked for. */
export const UPGRADE_REQUEST_EVENT = 'writing-studio:upgrade-request';

/**
 * Why the prompt is opening, when that is not simply "a locked control was
 * pressed".
 *
 * `dailyLimit` is the daily marking allowance running out — the highest-intent
 * moment in the whole product, and the one the prompt used to describe worst.
 * There is no `unlimitedMarking` feature key (marking is metered by COUNT, not
 * gated by plan), so the limit borrowed `fullFeedback` and the student was
 * shown a headline about criterion breakdowns when what had just happened was
 * "you have used your five markings for today". Both are true of Plus; only one
 * of them is the answer to the question they are asking.
 *
 * `pdfQuota` is a free account that has spent this month's PDF allowance (schema §35,
 * `consume_pdf_export`). The prompt quotes what each plan holds, so the free plan is
 * told its own allowance and the plan that includes more.
 *
 * `overview` is someone asking about the plan itself rather than about one locked
 * control: the header's "Get Plus", the plan comparison's button and the profile's
 * plan card. Those borrowed `fullFeedback` too, so a student who asked "what is
 * Plus?" was answered with a headline about criterion breakdowns.
 */
export type UpgradeReason = 'dailyLimit' | 'overview' | 'pdfQuota';

/** Open the friendly upgrade prompt for a feature (from any component). */
export const requestUpgrade = (feature: PremiumFeatureKey, reason?: UpgradeReason): void => {
  window.dispatchEvent(new CustomEvent(UPGRADE_REQUEST_EVENT, { detail: { feature, reason } }));
};
