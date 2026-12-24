import type { Prompt, PromptVerb } from '../../../types';
import {
  type QuestionRepair,
  type RepairPart,
  dropNonSyllabusTerms,
} from '../../../services/geminiService';
import { courseBandCeiling, leadingCommandVerb } from '../../../data/commandTerms';
import { promptBandForMark } from '../../../utils/guideBands';
import { lowerShoutedVerbs, questionProblems } from '../../../utils/questionStandard';
import {
  THIN_TERMS_BELOW,
  type TreeNode,
  broadenTermList,
  hasNonStandardRubric,
  hasOffSyllabusTerms,
  hasSyllabusTermGaps,
  hasTermProblem,
  isBelowStandard,
  isEmptyDotPoint,
  needsOutcomes,
  needsSamples,
  syllabusTermGaps,
  termContextFor,
  wordingProblems,
} from './auditModel';
import { type Suggestion, type SuggestionText, isKept, textOf } from './suggestions';

/**
 * What Fix does, worked out from what is wrong with each question.
 *
 * The studio used to have a button for each repair, up to four AI calls for one question, and
 * left the curator to work out which to press and in what order. Here the faults decide. What a
 * rule can mend is mended without AI, everything else goes in one call for the question, and a
 * sample answer is written last, for the question as it then stands.
 */
export type FixKind = 'questions' | 'wording' | 'guides' | 'terms' | 'outcomes' | 'samples';

export interface FixPlan {
  /** The dot point has no question, so one is written. */
  newQuestion: boolean;
  /** What a rule can mend without AI: the new values, saved straight away. */
  rules: Pick<Partial<Prompt>, 'question' | 'keywords'>;
  /** The verb the question opens with, when its tag names another. Proposed, without AI. */
  retag: PromptVerb | null;
  /** What the one AI call for this question is asked to write, and why. */
  parts: RepairPart[];
  faults: string[];
  sample: boolean;
}

const countTerms = (terms: string[] | undefined): number =>
  (terms ?? []).filter((t) => typeof t === 'string' && t.trim()).length;

/** The list without the entries that are not terms, and with the ones the dot point is built on. */
const mendTerms = (node: TreeNode): string[] => {
  const prompt = node.dataRef as Prompt;
  const context = termContextFor(prompt, node.dotPointText);
  const kept = dropNonSyllabusTerms(prompt.keywords, prompt.verb, context);
  const have = new Set(kept.map((t) => t.toLowerCase()));
  const missing = dropNonSyllabusTerms(syllabusTermGaps(node), prompt.verb, context);
  return [...kept, ...missing.filter((t) => !have.has(t.toLowerCase()))];
};

/**
 * @param only One kind of repair, or everything the question needs.
 * @param waiting True while a suggestion for this question waits for approval, so the same
 *   rewording is not paid for twice.
 */
export const planFix = (node: TreeNode, only: FixKind | null = null, waiting = false): FixPlan => {
  const wants = (kind: FixKind) => only === null || only === kind;
  const plan: FixPlan = {
    newQuestion: wants('questions') && isEmptyDotPoint(node),
    rules: {},
    retag: null,
    parts: [],
    faults: [],
    sample: wants('samples') && needsSamples(node),
  };
  if (node.type !== 'prompt') return plan;

  const prompt = node.dataRef as Prompt;
  const ask = (part: RepairPart, ...why: string[]) => {
    plan.parts.push(part);
    plan.faults.push(...why);
  };

  if (wants('wording') && !waiting && !isKept(prompt)) {
    const found = wordingProblems(node);
    if (found.some((p) => p.id === 'shoutedVerb'))
      plan.rules.question = lowerShoutedVerbs(prompt.question);
    if (found.some((p) => p.id === 'verbTag'))
      plan.retag = leadingCommandVerb(prompt.question)?.term ?? null;
    const why = found
      .filter((p) => p.id !== 'shoutedVerb' && p.id !== 'verbTag')
      .map((p) => p.detail);
    if (isBelowStandard(node) && prompt.qualityNotes?.trim())
      why.push(`A check against the standard said: "${prompt.qualityNotes.trim()}"`);
    if (prompt.contentFlag?.status === 'open' && prompt.contentFlag.reason?.trim())
      why.push(`A reader reported it: "${prompt.contentFlag.reason.trim()}"`);
    if (why.length > 0 && !prompt.isPastHSC) ask('wording', ...why);
  }
  if (wants('guides')) {
    if (node.stats.missingMarkingCriteria > 0) ask('guide', 'It has no marking guide.');
    else if (hasNonStandardRubric(node) && !waiting)
      ask('guide', 'Its marking guide is not mark bands from highest to lowest in HSC form.');
  }
  if (wants('terms') && hasTermProblem(node)) {
    if (hasOffSyllabusTerms(node) || hasSyllabusTermGaps(node))
      plan.rules.keywords = mendTerms(node);
    const listed = countTerms(plan.rules.keywords ?? prompt.keywords);
    if (listed < THIN_TERMS_BELOW)
      ask('terms', `It lists ${listed} syllabus term${listed === 1 ? '' : 's'}; 6 to 10 is usual.`);
  }
  if (wants('outcomes') && needsOutcomes(node)) ask('outcomes', 'No syllabus outcome is linked.');
  return plan;
};

export const hasRules = (plan: FixPlan): boolean => Object.keys(plan.rules).length > 0;

/** How many times the AI is called for it. */
export const aiCallsFor = (plan: FixPlan): number =>
  Number(plan.newQuestion) + Number(plan.parts.length > 0) + Number(plan.sample);

/** True when the plan does anything at all. */
export const fixesSomething = (plan: FixPlan): boolean =>
  aiCallsFor(plan) > 0 || hasRules(plan) || plan.retag !== null;

export interface FixTotals {
  /** Rows the run changes, or proposes a change to. */
  items: number;
  aiCalls: number;
  kinds: Record<FixKind, number>;
}

export const totalFixes = (plans: Iterable<FixPlan>): FixTotals => {
  const kinds = { questions: 0, wording: 0, guides: 0, terms: 0, outcomes: 0, samples: 0 };
  let items = 0;
  let aiCalls = 0;
  for (const plan of plans) {
    if (!fixesSomething(plan)) continue;
    items++;
    aiCalls += aiCallsFor(plan);
    if (plan.newQuestion) kinds.questions++;
    if (plan.rules.question !== undefined || plan.retag || plan.parts.includes('wording'))
      kinds.wording++;
    if (plan.parts.includes('guide')) kinds.guides++;
    if (plan.rules.keywords || plan.parts.includes('terms')) kinds.terms++;
    if (plan.parts.includes('outcomes')) kinds.outcomes++;
    if (plan.sample) kinds.samples++;
  }
  return { items, aiCalls, kinds };
};

const DOES: { kind: FixKind; say: (n: string, s: string) => string }[] = [
  { kind: 'questions', say: (n, s) => `${n} new question${s}` },
  { kind: 'wording', say: (n, s) => `${n} rewording${s}` },
  { kind: 'guides', say: (n, s) => `${n} marking guide${s}` },
  { kind: 'terms', say: (n, s) => `${n} term list${s}` },
  { kind: 'outcomes', say: (n, s) => `${n} outcome link${s}` },
  { kind: 'samples', say: (n, s) => `${n} sample answer${s}` },
];

/** What a run will do, in a sentence. */
export const describeFixes = ({ kinds, aiCalls }: FixTotals): string => {
  const does = DOES.filter((d) => kinds[d.kind] > 0).map((d) =>
    d.say(kinds[d.kind].toLocaleString('en-GB'), kinds[d.kind] === 1 ? '' : 's')
  );
  if (does.length === 0) return '';
  const last = does.pop();
  const cost =
    aiCalls === 0
      ? 'no AI needed'
      : `about ${aiCalls.toLocaleString('en-GB')} AI call${aiCalls === 1 ? '' : 's'}`;
  return `${does.length ? `${does.join(', ')} and ` : ''}${last}: ${cost}`;
};

/**
 * Sorts what came back into what fills a gap, saved straight away, and what replaces words that
 * are already there, which waits for approval.
 */
export const sortRepair = (
  prompt: Prompt,
  plan: FixPlan,
  repair: QuestionRepair,
  dotPointText: string | undefined
): { save: Partial<Prompt>; suggestion: Suggestion | null } => {
  const save: Partial<Prompt> = {};
  if (repair.keywords) save.keywords = broadenTermList(prompt.keywords ?? [], repair.keywords);
  if (repair.linkedOutcomes?.length) save.linkedOutcomes = repair.linkedOutcomes;

  const after: Partial<SuggestionText> = {};
  if (repair.question !== undefined) after.question = repair.question;
  if (repair.scenario !== undefined) after.scenario = repair.scenario;
  const verb = repair.verb ?? plan.retag;
  if (verb && verb !== prompt.verb) after.verb = verb;
  if (repair.markingCriteria) {
    // A guide written for a new verb belongs with that verb, even when there was none before.
    if (prompt.markingCriteria?.trim() || after.verb)
      after.markingCriteria = repair.markingCriteria;
    else save.markingCriteria = repair.markingCriteria;
  }
  if (Object.keys(after).length === 0) return { save, suggestion: null };
  return {
    save,
    suggestion: {
      promptId: prompt.id,
      before: textOf({ ...prompt, ...save }),
      after,
      reasons: repair.reasons,
      remaining: questionProblems({ ...prompt, ...after }, dotPointText).map((p) => p.detail),
    },
  };
};

/** Writes approved wording into the question, and brings what hangs off it into line. */
export const applyText = (
  prompt: Prompt,
  courseName: string,
  change: Partial<SuggestionText>
): void => {
  Object.assign(prompt, change);
  // The score was for the old wording.
  delete prompt.qualityScore;
  delete prompt.qualityNotes;
  if (change.verb) {
    const ceiling = courseBandCeiling(courseName, change.verb, prompt.totalMarks);
    if (ceiling) prompt.bandCeiling = ceiling;
    else delete prompt.bandCeiling;
  }
  // The guide and the verb decide which band a mark earns.
  if (change.verb || change.markingCriteria)
    prompt.sampleAnswers?.forEach((sample) => {
      sample.band = promptBandForMark(prompt, sample.mark);
    });
};
