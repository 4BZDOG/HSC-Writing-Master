/**
 * The learning cycle after a mark: what changed between two attempts at the
 * same question, what would earn the next mark, and whether a resubmission is
 * the student's own work or leans on an AI version they were shown.
 *
 * Pure, so every rule here is pinned by `tests/unit/attemptProgress.test.ts`
 * without a browser or a marker. The journal that feeds it lives in
 * `services/attemptJournal.ts`; the surfaces that read it are the Try again
 * brief, the attempt history and the "since your last attempt" panel in the
 * marking report.
 */
import type { EvaluationCriterion, EvaluationResult } from '../types';

// ---------------------------------------------------------------------------
// Criterion comparison
// ---------------------------------------------------------------------------

/**
 * How one criterion moved between two attempts.
 *
 * - `met`: below full marks last time, at full marks now. The headline case:
 *   the criterion the student has newly satisfied.
 * - `improved`: up, but still short of full marks.
 * - `held`: at full marks both times.
 * - `unchanged`: the same mark, below full marks.
 * - `dropped`: down. Said plainly, because a rewrite that fixes one criterion
 *   and loses another is the most common way a second attempt disappoints.
 * - `new`: only in the latest marking. The marker named it differently, or the
 *   rubric changed between attempts, so there is nothing honest to compare.
 */
export type CriterionMovement = 'met' | 'improved' | 'held' | 'unchanged' | 'dropped' | 'new';

export interface CriterionChange {
  criterion: string;
  previousMark: number | null;
  mark: number;
  maxMark: number;
  movement: CriterionMovement;
  /** What the marker said about this criterion in the LATEST marking. */
  feedback: string;
}

export interface AttemptComparison {
  previousMark: number;
  mark: number;
  totalMarks: number;
  markDelta: number;
  previousBand: number;
  band: number;
  bandDelta: number;
  /** Every criterion of the latest marking, in the marker's order. */
  criteria: CriterionChange[];
  /** The criteria that gained marks (`met` or `improved`), biggest gain first. */
  gains: CriterionChange[];
  /** The criteria that lost marks. */
  losses: CriterionChange[];
  /** Criteria at full marks now that were not last time. */
  newlyMetCount: number;
}

/**
 * A criterion's identity across two markings. The marker writes the criterion
 * from the question's marking guide, so the same criterion usually comes back
 * with the same words; case, punctuation and a leading number ("1. Explains…")
 * are noise.
 */
export const criterionKey = (text: string): string =>
  text
    .toLowerCase()
    .replace(/^\s*(?:criterion\s*)?\d+[.):-]?\s*/, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const wordSet = (text: string): Set<string> =>
  new Set(
    criterionKey(text)
      .split(' ')
      .filter((w) => w.length > 2)
  );

/** Share of words two criterion names have in common (Jaccard), 0–1. */
const nameOverlap = (a: string, b: string): number => {
  const sa = wordSet(a);
  const sb = wordSet(b);
  if (!sa.size || !sb.size) return 0;
  let shared = 0;
  sa.forEach((w) => {
    if (sb.has(w)) shared++;
  });
  return shared / (sa.size + sb.size - shared);
};

/** Below this overlap two differently worded criteria are not the same one. */
const MIN_NAME_OVERLAP = 0.5;

/**
 * Pairs each criterion of the latest marking with its counterpart in the
 * previous one: an exact name first, then the closest wording, then — when both
 * markings have the same number of criteria and the same marks on offer in the
 * same order — position. Each previous criterion is used at most once.
 */
export const matchCriteria = (
  previous: EvaluationCriterion[],
  current: EvaluationCriterion[]
): (EvaluationCriterion | null)[] => {
  const used = new Set<number>();
  const matches: (EvaluationCriterion | null)[] = current.map(() => null);

  // 1. Exact (normalised) names.
  current.forEach((c, i) => {
    const key = criterionKey(c.criterion);
    const j = previous.findIndex((p, k) => !used.has(k) && criterionKey(p.criterion) === key);
    if (j >= 0) {
      used.add(j);
      matches[i] = previous[j];
    }
  });

  // 2. The closest wording, when it is close enough.
  current.forEach((c, i) => {
    if (matches[i]) return;
    let best = -1;
    let bestScore = MIN_NAME_OVERLAP;
    previous.forEach((p, k) => {
      if (used.has(k)) return;
      const score = nameOverlap(p.criterion, c.criterion);
      if (score >= bestScore) {
        best = k;
        bestScore = score;
      }
    });
    if (best >= 0) {
      used.add(best);
      matches[i] = previous[best];
    }
  });

  // 3. Position, only when the two rubrics have the same shape.
  const sameShape =
    previous.length === current.length &&
    previous.every((p, k) => p.maxMark === current[k].maxMark);
  if (sameShape) {
    current.forEach((_, i) => {
      if (!matches[i] && !used.has(i)) {
        used.add(i);
        matches[i] = previous[i];
      }
    });
  }

  return matches;
};

const movementOf = (previous: number | null, mark: number, max: number): CriterionMovement => {
  if (previous === null) return 'new';
  if (mark > previous) return mark >= max ? 'met' : 'improved';
  if (mark < previous) return 'dropped';
  return mark >= max ? 'held' : 'unchanged';
};

/** The comparison the "since your last attempt" panel draws. */
export const compareAttempts = (
  previous: Pick<EvaluationResult, 'overallMark' | 'overallBand' | 'criteria'>,
  current: Pick<EvaluationResult, 'overallMark' | 'overallBand' | 'criteria'>,
  totalMarks: number
): AttemptComparison => {
  const prevCriteria = previous.criteria ?? [];
  const currCriteria = current.criteria ?? [];
  const matches = matchCriteria(prevCriteria, currCriteria);

  const criteria: CriterionChange[] = currCriteria.map((c, i) => {
    const before = matches[i];
    const previousMark = before ? before.mark : null;
    return {
      criterion: c.criterion,
      previousMark,
      mark: c.mark,
      maxMark: c.maxMark,
      movement: movementOf(previousMark, c.mark, c.maxMark),
      feedback: c.feedback,
    };
  });

  const gain = (c: CriterionChange) => c.mark - (c.previousMark ?? c.mark);
  const gains = criteria
    .filter((c) => c.movement === 'met' || c.movement === 'improved')
    .sort((a, b) => gain(b) - gain(a));
  const losses = criteria.filter((c) => c.movement === 'dropped');

  return {
    previousMark: previous.overallMark,
    mark: current.overallMark,
    totalMarks,
    markDelta: current.overallMark - previous.overallMark,
    previousBand: previous.overallBand,
    band: current.overallBand,
    bandDelta: current.overallBand - previous.overallBand,
    criteria,
    gains,
    losses,
    newlyMetCount: criteria.filter((c) => c.movement === 'met').length,
  };
};

// ---------------------------------------------------------------------------
// The next mark
// ---------------------------------------------------------------------------

export interface GuidanceItem {
  criterion: string;
  mark: number;
  maxMark: number;
  /** Marks this criterion still has to give. */
  shortfall: number;
  /** What the marker said is missing. */
  feedback: string;
}

export interface NextMarkGuidance {
  /** The mark the student is working toward: one above the last, capped at the total. */
  targetMark: number;
  /** Criteria short of full marks, the biggest shortfall first. */
  focus: GuidanceItem[];
  /** The marker's own "to improve" list, as written. */
  improvements: string[];
  /** The marker's one-line next step, when it gave one. */
  quickTip?: string;
}

/**
 * What a student needs in front of them to rewrite on their own: where the
 * marks were lost and what the marker said about each, WITHOUT the rewrite. The
 * Try again brief reads this, and deliberately never the improved response —
 * the point of the attempt is that the words are theirs.
 */
export const nextMarkGuidance = (
  result: Pick<EvaluationResult, 'overallMark' | 'criteria' | 'improvements' | 'quickTip'>,
  totalMarks: number,
  limit = 4
): NextMarkGuidance => {
  const focus = (result.criteria ?? [])
    .map((c) => ({
      criterion: c.criterion,
      mark: c.mark,
      maxMark: c.maxMark,
      shortfall: Math.max(0, c.maxMark - c.mark),
      feedback: c.feedback,
    }))
    .filter((c) => c.shortfall > 0)
    // Stable: equal shortfalls keep the marker's order, which follows the guide.
    .sort((a, b) => b.shortfall - a.shortfall)
    .slice(0, limit);
  return {
    targetMark: Math.min(totalMarks, result.overallMark + 1),
    focus,
    improvements: (result.improvements ?? []).filter((s) => s && s.trim()),
    quickTip: result.quickTip?.trim() || undefined,
  };
};

// ---------------------------------------------------------------------------
// Independent or assisted
// ---------------------------------------------------------------------------

/** Words per shingle. Four running words copied verbatim is a borrowed phrase, not a shared term. */
const SHINGLE = 4;

const shingleWords = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, ' ')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

export const shingles = (text: string, size = SHINGLE): Set<string> => {
  const words = shingleWords(text);
  const out = new Set<string>();
  for (let i = 0; i + size <= words.length; i++) out.add(words.slice(i, i + size).join(' '));
  return out;
};

/**
 * The share of an answer's running phrases that appear in an AI-written text
 * and NOT in the student's own earlier submissions, 0–1.
 *
 * The exclusion is what makes this fair. An improved response is the student's
 * own answer lifted by a mark, so most of its wording is theirs to begin with:
 * resubmitting their own sentences must not read as copying the rewrite. Only
 * the phrases the AI added count.
 */
export const aiWordingShare = (
  answer: string,
  aiTexts: string[],
  ownEarlierTexts: string[] = []
): number => {
  const mine = shingles(answer);
  if (mine.size === 0) return 0;
  const own = new Set<string>();
  ownEarlierTexts.forEach((t) => shingles(t).forEach((s) => own.add(s)));
  const aiOnly = new Set<string>();
  aiTexts.forEach((t) =>
    shingles(t).forEach((s) => {
      if (!own.has(s)) aiOnly.add(s);
    })
  );
  if (aiOnly.size === 0) return 0;
  let borrowed = 0;
  mine.forEach((s) => {
    if (aiOnly.has(s)) borrowed++;
  });
  return borrowed / mine.size;
};

/**
 * At or above this share the answer is recorded as AI-assisted, whether or not
 * the student pressed "Use this version": they may have retyped it.
 */
export const ASSISTED_SHARE = 0.15;
/**
 * After "Use this version" (or "Use my version" from chosen edits), a lower bar:
 * the draft started as AI text, so a modest amount of it surviving still counts.
 */
export const ASSISTED_SHARE_AFTER_ADOPTING = 0.05;

export interface AssistanceVerdict {
  assisted: boolean;
  /** The share measured, 0–1, kept with the attempt so a teacher can see the basis. */
  aiShare: number;
}

export const judgeAssistance = (
  answer: string,
  aiTexts: string[],
  ownEarlierTexts: string[],
  adoptedAiText: boolean
): AssistanceVerdict => {
  const aiShare = aiWordingShare(answer, aiTexts, ownEarlierTexts);
  const assisted =
    aiShare >= ASSISTED_SHARE || (adoptedAiText && aiShare >= ASSISTED_SHARE_AFTER_ADOPTING);
  return { assisted, aiShare: Math.round(aiShare * 1000) / 1000 };
};

// ---------------------------------------------------------------------------
// Adopted AI text, per question, for this tab
// ---------------------------------------------------------------------------

/**
 * Questions whose draft has had AI text put into it in this tab ("Use this
 * version" and the review's "Use my version"). In memory on purpose: the
 * wording share above is the durable test, and this only lowers its bar for
 * the attempt the student is plainly building from the rewrite.
 */
const adopted = new Set<string>();

export const markDraftAdoptedAi = (promptId: string): void => {
  if (promptId) adopted.add(promptId);
};

/** Read once per marking, then cleared: the next attempt starts clean. */
export const takeDraftAdoptedAi = (promptId: string): boolean => {
  const had = adopted.has(promptId);
  adopted.delete(promptId);
  return had;
};

/** For tests. */
export const resetAdoptedAi = (): void => adopted.clear();
