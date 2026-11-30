import {
  PREMIUM_FEATURES,
  planFeatureKeys,
  schoolInvoicingEnabled,
  type Plan,
  type PremiumFeatureKey,
} from '../services/entitlements';
// From the leaf modules, not via entitlements: see services/planLimits.ts.
// The free-tier figures come from planPolicy so the table shows what THIS
// deployment actually enforces, overrides included — not the shipped default.
import { freeTierLimits, monetisationEnabled } from '../services/planPolicy';
import { FREE_DAILY_AI_CALLS, PAID_DAILY_AI_CALLS } from '../services/planLimits';
import { fallbackPlanPrices, type PlanPriceText } from '../services/livePrices';

/**
 * The Free / Plus / School comparison, DERIVED from the entitlement rules
 * rather than written out by hand.
 *
 * The point of deriving it: a marketing table that is maintained separately
 * from the gates it describes will eventually lie. Here, unlocking a feature
 * for Plus in `services/entitlements.ts` moves the tick in this table on the
 * next render, and removing a feature key removes its row entirely.
 *
 * To add a row for a NEW gated feature: add the key to `PREMIUM_FEATURES` and
 * `PLAN_FEATURES` in entitlements, then give it a short label in `ROW_LABELS`
 * below. Features with no label are skipped, so a half-finished feature never
 * leaks into the table.
 */

export const COMPARED_PLANS: Plan[] = ['free', 'plus', 'school'];

export interface PlanCell {
  /** `partial` renders in amber — free gets some of this, not all of it. */
  kind: 'yes' | 'no' | 'partial' | 'text';
  /** Shown instead of a tick/cross when present. */
  text?: string;
}

export interface PlanRow {
  id: string;
  label: string;
  /** One line of context under the label. */
  note?: string;
  cells: Record<Plan, PlanCell>;
}

/**
 * Short table labels for each gated feature. `PREMIUM_FEATURES[key].title` is
 * written for the upgrade prompt ("AI Answer Upgrades"); a table column wants
 * something terser and lower-case-friendly. Keyed so the compiler flags a new
 * feature that nobody has labelled.
 */
const ROW_LABELS: Record<PremiumFeatureKey, { label: string; note?: string }> = {
  advancedQuestions: {
    label: 'Question difficulty',
    note: 'Command-term tiers, from Identify through to Evaluate',
  },
  fullFeedback: {
    label: 'Marking feedback',
    note: 'How much of the marker’s reasoning you see',
  },
  sampleAnswers: {
    label: 'Sample answers',
    note: 'Band-level exemplars to compare your writing against',
  },
  answerUpgrades: {
    label: 'AI answer upgrades',
    note: 'Your own words rewritten one step higher: a band, or a mark',
  },
  examMode: {
    label: 'Exam simulation',
    note: 'Timed, unassisted, with post-exam analysis',
  },
  outcomeBriefing: {
    label: 'Outcome briefings',
    note: 'What each linked syllabus outcome wants from the question in front of you',
  },
  pdfExport: {
    label: 'PDF report export',
    note: 'Marking reports you can keep, print or hand in',
  },
  cohortReports: {
    label: 'Class & school reports',
    note: 'Progress reports for a whole class or school, as PDFs',
  },
  handwritingUpload: {
    label: 'Handwritten answers',
    note: 'Photograph or scan your handwritten answer, then have it transcribed and marked',
  },
  aiContentStudio: {
    label: 'AI Content Studio',
    // The role restriction belongs in the table, not just in the code: the plan
    // unlocks the studio, but `canUseAiGeneration` keeps it to staff, so a tick
    // in the Plus column without this note reads as a promise to a student.
    note: 'Teacher and admin accounts — generate questions, rubrics and sample answers',
  },
};

/**
 * What the free tier gets for the features it holds PARTIALLY. Without this
 * the table would show a bare cross against "Sample answers" for a plan that
 * does, in fact, include Bands 1–3 — technically derived, and misleading.
 *
 * A FUNCTION, not a module-level object: interpolating an imported constant at
 * module-init time is what crashed the production bundle once already (see the
 * note in services/planLimits.ts). Everything here is read at call time.
 */
const freePartialLabels = (): Partial<Record<PremiumFeatureKey, string>> => ({
  advancedQuestions: `Tiers 1–${freeTierLimits().maxQuestionTier}`,
  fullFeedback: 'Summary + band',
  sampleAnswers: `Bands 1–${freeTierLimits().maxSampleBand}`,
});

/** What a paid plan gets for those same partial features. */
const paidFullLabels = (): Partial<Record<PremiumFeatureKey, string>> => ({
  advancedQuestions: 'All tiers 1–6',
  fullFeedback: 'Every criterion',
  sampleAnswers: 'All bands',
});

/**
 * Does `plan` hold this feature in full, as the app will actually behave?
 *
 * Not the same question as `planFeatureKeys(plan).includes(key)`, and the
 * difference is what made this table lie. Two deployment switches open a gate
 * without moving the feature between plans, so the feature→plan map still
 * reports it locked while the running app hands it over:
 *
 *   - `VITE_MONETISATION_ENABLED=false` opens EVERY gate (isFeatureLocked
 *     short-circuits on it), so a pilot deployment was showing its users a
 *     table of crosses against features they were freely using.
 *   - `VITE_FREE_TIER_FULL_FEEDBACK=true` turns off the summary-only
 *     restriction, so the free tier gets the criterion breakdown while this
 *     table went on advertising "Summary + band" as the limit.
 *
 * The gates themselves are the authority; this mirrors their conditions.
 */
const planHoldsInFull = (plan: Plan, key: PremiumFeatureKey): boolean => {
  if (!monetisationEnabled()) return true;
  if (planFeatureKeys(plan).includes(key)) return true;
  // Free-tier-only escape hatches, matching services/entitlements.ts.
  return plan === 'free' && key === 'fullFeedback' && !freeTierLimits().summaryFeedbackOnly;
};

const cellFor = (plan: Plan, key: PremiumFeatureKey): PlanCell => {
  if (!planHoldsInFull(plan, key)) {
    const partial = plan === 'free' ? freePartialLabels()[key] : undefined;
    return partial ? { kind: 'partial', text: partial } : { kind: 'no' };
  }
  const full = paidFullLabels()[key];
  return full ? { kind: 'text', text: full } : { kind: 'yes' };
};

const emptyCells = (): Record<Plan, PlanCell> => ({
  free: { kind: 'no' },
  plus: { kind: 'no' },
  school: { kind: 'no' },
});

/** The comparison rows, in reading order: limits first, then features. */
export const buildPlanComparison = (): PlanRow[] => {
  const rows: PlanRow[] = [
    {
      id: 'evaluations',
      label: 'Marked evaluations',
      // The paid cell says "No daily limit", not "Unlimited": marking is not
      // metered for paid plans (has_unlimited_evaluations), but every AI call,
      // marking included, still draws on the daily allowance in the row below.
      // "Unlimited" next to "300 calls" was a promise the table broke itself.
      note: 'Full AI marking of an answer you have written. Paid plans share the daily AI allowance below.',
      cells: {
        free: monetisationEnabled()
          ? { kind: 'text', text: `${freeTierLimits().evalLimit} per day` }
          : // Nothing is being sold, and neither half of the app meters
            // marking in that state (api/gemini.ts skips consume_evaluation),
            // so quoting a daily cap here would invent one.
            { kind: 'text', text: 'Unlimited' },
        plus: { kind: 'text', text: 'No daily limit' },
        school: { kind: 'text', text: 'No daily limit' },
      },
    },
    {
      id: 'ai-allowance',
      label: 'Daily AI allowance',
      note: 'Total AI calls a day, including hints and generation',
      cells: {
        free: { kind: 'text', text: `${FREE_DAILY_AI_CALLS} calls` },
        plus: { kind: 'text', text: `${PAID_DAILY_AI_CALLS} calls` },
        school: { kind: 'text', text: `${PAID_DAILY_AI_CALLS} calls` },
      },
    },
  ];

  // Feature rows, in the display order of PREMIUM_FEATURES so the table and
  // the upgrade prompt always agree on ordering.
  (Object.keys(PREMIUM_FEATURES) as PremiumFeatureKey[]).forEach((key) => {
    const meta = ROW_LABELS[key];
    if (!meta) return;
    rows.push({
      id: key,
      label: meta.label,
      note: meta.note,
      cells: {
        free: cellFor('free', key),
        plus: cellFor('plus', key),
        school: cellFor('school', key),
      },
    });
  });

  rows.push({
    id: 'coverage',
    label: 'Who it covers',
    note: 'A School licence is bought per seat and covers everyone in the school',
    cells: {
      ...emptyCells(),
      free: { kind: 'text', text: 'One person' },
      // Bought by a student or by a parent for their child; either way one account holds it.
      plus: { kind: 'text', text: 'One student' },
      school: { kind: 'text', text: 'Your whole school' },
    },
  });

  // How it is bought. School names the invoice route only where this deployment
  // offers it, so the table never promises a purchase order the form cannot take.
  rows.push({
    id: 'payment',
    label: 'Payment',
    cells: {
      ...emptyCells(),
      free: { kind: 'text', text: 'Nothing to pay' },
      plus: { kind: 'text', text: 'Card, monthly or yearly, by the student or a parent' },
      school: {
        kind: 'text',
        text: schoolInvoicingEnabled()
          ? 'Card, or invoice against a purchase order'
          : 'Card, per seat',
      },
    },
  });

  return rows;
};

/**
 * Who each plan is FOR, in a few words, printed under its name. The tagline
 * below says what it does; this says who should be looking at it, which is
 * the question a buyer is actually asking.
 */
export const PLAN_AUDIENCES: Record<Plan, string> = {
  free: 'To try it out',
  // One student, whoever pays: the student, or a parent buying it for them.
  // "For your own HSC" read wrongly to a parent, who is the other buyer.
  plus: 'For one student',
  school: 'For a whole cohort',
};

/**
 * The one-line pitch for each plan, used above the table and anywhere a full
 * table would be too much.
 */
export const PLAN_TAGLINES: Record<Plan, string> = {
  free: 'Enough to practise with, every day, at no cost.',
  // Not "the authoring tools for one teacher": the studio is role-gated, so a
  // student who pays for Plus does not get it, and a teacher holds Plus anyway.
  plus: 'The full marking toolkit for one person. Teacher accounts hold it as a staff perk.',
  // What School adds over Plus is COVERAGE and the cohort reports. The studio
  // is a Plus feature that teachers already hold, so it is not what School sells.
  school: 'Plus for every student and teacher in the school, and the class and school reports.',
};

/** The text with its GST note after it, or the text alone when there is no note. */
const withGst = (text: string, gst: string | null): string => (gst ? `${text} ${gst}` : text);

/**
 * The price line under a plan's name in the comparison cards. Takes the price
 * text as an argument, so a live price can be shown; with nothing passed it is
 * the env text, which is what the cards showed before live prices.
 *
 * A function, not a constant: the price text is read when it is called, never at
 * module load, so a bundle that joins chunks in the wrong order cannot read it
 * before its module has initialised (see services/planLimits.ts).
 */
export const planPriceLine = (plan: Plan, prices: PlanPriceText = fallbackPlanPrices()): string => {
  if (plan === 'free') return 'Free, always';
  if (plan === 'school') {
    return withGst(
      `${prices.schoolSeat} per student, per ${prices.schoolSeatInterval}`,
      prices.schoolSeatGst
    );
  }
  // Monthly and yearly share one line. It says GST only when both prices agree on it.
  const plusGst =
    prices.yearlyGst && prices.yearlyGst === prices.monthlyGst ? prices.yearlyGst : null;
  return withGst(`${prices.yearly}/year or ${prices.monthly}/month`, plusGst);
};
