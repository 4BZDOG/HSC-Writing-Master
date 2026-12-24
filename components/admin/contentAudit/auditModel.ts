import { Course, Topic, SubTopic, DotPoint, Prompt, StatePath } from '../../../types';
import { outcomesForYear, yearOfTopic } from '../../../utils/syllabusYear';
import { SUBJECT_AREAS, subjectAreaOf, type SubjectArea } from '../../../utils/subjectAreas';
import { extractCommandVerb } from '../../../data/commandTerms';
import { promptHasExemplarMismatch, sampleCountsAsAnswer } from '../../../utils/exemplarAudit';
import { dropNonSyllabusTerms, isSyllabusTerm } from '../../../services/geminiService';
import { courseWideWords, missingSyllabusTerms } from '../../../utils/syllabusTermGaps';
import { guideStyleProblem } from '../../../utils/markingGuideLadder';
import { type QuestionProblem, questionProblems } from '../../../utils/questionStandard';
import { isKept } from './suggestions';

/**
 * The audit tree's shared vocabulary — the node shape, the filter/action enums,
 * the "what counts as a gap" predicates, and the builder that turns the course
 * library into the annotated tree. Extracted from ContentAuditModal so the
 * predicates have a single home shared by the task assembly, the button target
 * counts, and the tree badges, and so the 2000-line modal is not also the
 * definition site for its data model.
 */

export type NodeType = 'faculty' | 'course' | 'topic' | 'subTopic' | 'dotPoint' | 'prompt';

/**
 * What sits behind a faculty row. A faculty is not a syllabus level — there is
 * no NESA entity for it and nothing in the data model to point at — it is the
 * grouping a school already works in, so the node carries the grouping itself
 * rather than a reference to a stored thing.
 */
export interface FacultyGroup {
  area: SubjectArea;
  courses: Course[];
}

/** The id a faculty row is addressed by. Prefixed so it can never collide
 *  with a course id, which is what every other top-level node used to be. */
export const facultyNodeId = (area: SubjectArea): string => `faculty:${area}`;

export interface TreeNode {
  id: string;
  parentId?: string;
  type: NodeType;
  label: string;
  children?: TreeNode[];
  stats: {
    questions: number;
    samples: number;
    missingSamples: number;
    missingOutcomes: number;
    missingMarkingCriteria: number;
    rubricNotDescending: number;
    totalDotPoints: number;
    coveredDotPoints: number;
  };
  verbInfo?: {
    term: string;
    tier: number;
  };
  /**
   * The syllabus text this node sits under, carried on PROMPT nodes only.
   *
   * `missingSyllabusTerms` compares a question against the dot point that owns
   * it, and a predicate is handed a node and nothing else — so the one piece of
   * a prompt's surroundings that check needs travels with it.
   */
  dotPointText?: string;
  /**
   * The sub-topic and topic names a PROMPT node sits under, and its course's
   * wallpaper words: what `missingSyllabusTerms` needs to check the terms a
   * heading names ("Inflation") as well as the dot point's phrases.
   */
  headings?: readonly string[];
  courseWideWords?: ReadonlySet<string>;
  dataRef: Course | Topic | SubTopic | DotPoint | Prompt | FacultyGroup;
  /**
   * The syllabus path this node sits at. Empty for a faculty, which sits above
   * every path — anything reading `path.courseId` must handle that, and
   * `ContentAuditModal`'s `clearTargets` resolves a faculty to its courses
   * rather than pretending it has one.
   */
  path: StatePath;
}

/**
 * The gap filters the rail offers. Every one of them is declared once in
 * `AUDIT_FILTERS` below — the chip, the header count and "Select All Filtered"
 * all read that list, so a filter can no longer exist in one of the three and
 * be missing from the others.
 *
 * `unEnriched` used to be a member here and is gone: it had a predicate, a
 * count and a select branch, but no chip ever rendered it, so nothing could
 * reach it.
 */
export type AuditFilterId =
  | 'emptyDotPoints'
  | 'missingRubrics'
  | 'missingSamples'
  | 'missingOutcomes'
  | 'questionWording'
  | 'lowQuality'
  | 'rubricNotDescending'
  | 'syllabusTerms'
  | 'flagged'
  | 'exemplarMismatch';

export type VisibilityFilter = AuditFilterId | null;

// Gap predicates shared by the task assembly, the button target counts, and
// the tree badges — one definition of "what counts as a gap".
export const isEmptyDotPoint = (n: TreeNode) => n.type === 'dotPoint' && n.stats.questions === 0;
export const needsSamples = (n: TreeNode) => n.type === 'prompt' && n.stats.samples === 0;
export const hasNonStandardRubric = (n: TreeNode) =>
  n.type === 'prompt' && n.stats.rubricNotDescending > 0;
export const needsOutcomes = (n: TreeNode) => n.type === 'prompt' && n.stats.missingOutcomes > 0;
export const hasSamplesToRecalibrate = (n: TreeNode) => n.type === 'prompt' && n.stats.samples > 0;

/**
 * Fewer terms than this and a question's Syllabus Terms list is thin: the
 * generator asks for 6-10, and many shipped questions were written with four or
 * five, before the terms carried their must-use and supporting split.
 */
export const THIN_TERMS_BELOW = 6;
export const hasThinTerms = (n: TreeNode) =>
  n.type === 'prompt' &&
  ((n.dataRef as Prompt).keywords ?? []).filter((k) => typeof k === 'string' && k.trim()).length <
    THIN_TERMS_BELOW;

/**
 * A broadened list: every term the question already has, in its order, then the
 * generated terms it does not have yet (matched without case), up to ten in all.
 * Nothing already on a list is removed or moved, so a teacher's own terms survive a run.
 */
export const broadenTermList = (existing: string[], generated: string[], cap = 10): string[] => {
  const out = existing.filter((k) => typeof k === 'string' && k.trim());
  const seen = new Set(out.map((k) => k.trim().toLowerCase()));
  for (const term of generated) {
    if (out.length >= Math.max(cap, existing.length)) break;
    const key = term.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(term.trim());
  }
  return out;
};
export const qualityOf = (n: TreeNode): number | null =>
  n.type === 'prompt' ? ((n.dataRef as Prompt).qualityScore ?? null) : null;
/**
 * Under 75 the check found at least one rule of the question standard broken (the scale is in
 * `services/geminiService`, QUESTION_SCORE_SCALE). A question whose wording a curator has read
 * and kept is no longer listed.
 */
export const STANDARD_SCORE = 75;
export const isBelowStandard = (n: TreeNode) => {
  const q = qualityOf(n);
  return q !== null && q < STANDARD_SCORE && !isKept(n.dataRef as Prompt);
};
// A question counts as flagged when it, or any of its sample answers, carries
// an OPEN user-raised content flag (see ContentFlag in types.ts).
export const isFlagged = (n: TreeNode): boolean => {
  if (n.type !== 'prompt') return false;
  const p = n.dataRef as Prompt;
  return (
    p.contentFlag?.status === 'open' ||
    (p.sampleAnswers || []).some((sa) => sa.contentFlag?.status === 'open')
  );
};

/**
 * The syllabus dot point and the question are built on a term the question's
 * Syllabus Terms list leaves out.
 *
 * See `utils/syllabusTermGaps.ts` for why the rule is asymmetric: a PHRASE
 * needs the dot point and either the question or its scenario, a lone WORD
 * needs all three. A question with no scenario is still checked on phrases.
 *
 * Memoised per prompt object, and re-derived if the dot point's own words
 * changed underneath it — the answer depends on both, and only the prompt is a
 * stable key.
 */
const termGapCache = new WeakMap<
  Prompt,
  { dotPointText: string; headings: string; terms: string[] }
>();

export const syllabusTermGaps = (n: TreeNode): string[] => {
  if (n.type !== 'prompt') return [];
  const prompt = n.dataRef as Prompt;
  const dotPointText = n.dotPointText ?? '';
  const headings = (n.headings ?? []).join('\n');
  const cached = termGapCache.get(prompt);
  if (cached && cached.dotPointText === dotPointText && cached.headings === headings)
    return cached.terms;
  // Every candidate must also pass the app's own term rule, with the same
  // context the repair uses (`repairPlan.ts`). This lives here rather than in
  // `utils/syllabusTermGaps`, because `services/geminiService` already imports
  // that module; importing back would be a cycle.
  const context = termContextFor(prompt, dotPointText);
  const terms = missingSyllabusTerms(dotPointText, prompt, {
    headings: n.headings,
    courseWideWords: n.courseWideWords,
  }).filter((t) => isSyllabusTerm(t, prompt.verb, context));
  termGapCache.set(prompt, { dotPointText, headings, terms });
  return terms;
};

export const hasSyllabusTermGaps = (n: TreeNode): boolean => syllabusTermGaps(n).length > 0;

/**
 * The question's syllabus-terms list carries something that is not a syllabus
 * term — the command verb, a generic academic word, a connective, an over-long
 * phrase, or a duplicate.
 *
 * `dropNonSyllabusTerms` is the app's own rule, the one `keywordInstruction`
 * has always stated and `sanitiseKeywords` has always applied to newly
 * generated lists. This asks the same question of content that predates it:
 * 25 of the 418 shipped questions fail, most of them ending "… | because |
 * therefore | consequently", which is what a student is told to make sure
 * their answer contains.
 *
 * Memoised per prompt OBJECT for the same reason `hasExemplarMismatch` is:
 * this runs for the header counts and again for the filter, on every change to
 * the library, and Immer hands back the same object for anything a batch task
 * did not touch.
 */
const offSyllabusCache = new WeakMap<Prompt, { dotPointText: string; result: boolean }>();

/**
 * The text a term may be drawn from: the question, its scenario and the dot
 * point it answers. A phrase the text uses verbatim is a term even when it is
 * longer than a clause-length cap, so the dot point has to be part of it.
 */
export const termContextFor = (prompt: Prompt, dotPointText?: string): string =>
  [prompt.question, prompt.scenario, dotPointText].filter(Boolean).join(' ');

export const offSyllabusTermCount = (prompt: Prompt, dotPointText?: string): number => {
  const listed = (prompt.keywords ?? []).filter((k) => typeof k === 'string' && k.trim());
  const context = termContextFor(prompt, dotPointText);
  return listed.length - dropNonSyllabusTerms(listed, prompt.verb, context).length;
};

const wordingCache = new WeakMap<Prompt, { dotPointText: string; problems: QuestionProblem[] }>();

/**
 * What a rule can see is wrong with the question itself. Empty once a curator has read the
 * wording and kept it.
 */
export const wordingProblems = (n: TreeNode): QuestionProblem[] => {
  if (n.type !== 'prompt') return [];
  const prompt = n.dataRef as Prompt;
  if (isKept(prompt)) return [];
  const dotPointText = n.dotPointText ?? '';
  const cached = wordingCache.get(prompt);
  if (cached && cached.dotPointText === dotPointText) return cached.problems;
  const problems = questionProblems(prompt, dotPointText);
  wordingCache.set(prompt, { dotPointText, problems });
  return problems;
};

export const hasWordingProblem = (n: TreeNode): boolean => wordingProblems(n).length > 0;

/**
 * Keyed on the dot point's text as well as the prompt object, for the same
 * reason `termGapCache` is: the answer depends on the dot point's own words.
 */
export const hasOffSyllabusTerms = (n: TreeNode): boolean => {
  if (n.type !== 'prompt') return false;
  const prompt = n.dataRef as Prompt;
  const dotPointText = n.dotPointText ?? '';
  const cached = offSyllabusCache.get(prompt);
  if (cached && cached.dotPointText === dotPointText) return cached.result;
  const result = offSyllabusTermCount(prompt, dotPointText) > 0;
  offSyllabusCache.set(prompt, { dotPointText, result });
  return result;
};

// A question counts as having an exemplar mismatch when one of its sample
// answers is mechanically out of step with the band it claims — a warning-level
// finding from utils/exemplarAudit (e.g. a top-band exemplar far too short). A
// no-AI triage list, complementary to the AI quality screen behind `lowQuality`.
/**
 * Memoised per prompt OBJECT, not per id.
 *
 * `promptHasExemplarMismatch` word-counts and keyword-scans every sample answer
 * it is given — around 800 samples across the shipped courses. It is called
 * from the header counts and from the filter, and both re-run on every change
 * to `courses`, which during a batch run is once per completed task. Immer
 * hands back the SAME object for anything the task did not touch, so keying the
 * cache on identity re-audits exactly the prompts that actually changed and
 * nothing else. A WeakMap so a deleted prompt takes its entry with it.
 */
const exemplarMismatchCache = new WeakMap<Prompt, { dotPointText: string; result: boolean }>();

export const hasExemplarMismatch = (n: TreeNode): boolean => {
  if (n.type !== 'prompt') return false;
  const prompt = n.dataRef as Prompt;
  // The dot point decides which of the question's terms an exemplar was
  // expected to use, so it is part of the answer and part of the key — the
  // same reason `termGapCache` above carries it.
  const dotPointText = n.dotPointText ?? '';
  const cached = exemplarMismatchCache.get(prompt);
  if (cached && cached.dotPointText === dotPointText) return cached.result;
  const result = promptHasExemplarMismatch(prompt, dotPointText);
  exemplarMismatchCache.set(prompt, { dotPointText, result });
  return result;
};

/**
 * The question's Syllabus Terms list needs work: entries that are not terms, a term its dot
 * point is built on left out, or too few to guide a student. A past HSC question's list is what
 * its marking was calibrated on, so it is left to be edited by hand.
 */
export const hasTermProblem = (n: TreeNode): boolean =>
  n.type === 'prompt' &&
  !(n.dataRef as Prompt).isPastHSC &&
  (hasThinTerms(n) || hasOffSyllabusTerms(n) || hasSyllabusTermGaps(n));

/** What is wrong with the list, in a sentence or two. */
const termProblemText = (n: TreeNode): string => {
  const prompt = n.dataRef as Prompt;
  const listed = (prompt.keywords ?? []).filter((k) => typeof k === 'string' && k.trim()).length;
  const stray = offSyllabusTermCount(prompt, n.dotPointText);
  const gaps = syllabusTermGaps(n);
  const says: string[] = [];
  if (hasThinTerms(n))
    says.push(`It lists ${listed} syllabus term${listed === 1 ? '' : 's'}; 6 to 10 is usual.`);
  if (stray > 0)
    says.push(
      `${stray} entr${stray === 1 ? 'y is' : 'ies are'} not a syllabus term: a command verb, a generic word, an over-long phrase or a duplicate.`
    );
  if (gaps.length > 0)
    says.push(
      `It leaves out ${gaps.join(', ')}, which the dot point and the question are built on.`
    );
  return says.join(' ');
};

/**
 * The filter rail, declared once.
 *
 * There used to be three copies of these predicates — one in the header's
 * `counts`, one in the modal's `filterNode`, one in `handleSmartSelect` — and
 * they had already drifted: the third was missing the mistagged verb,
 * `flagged` and `exemplarMismatch`, so "Select All Filtered" silently selected
 * nothing for those three chips and reported "Selected 0 items". One list is
 * the fix, because it is the only shape in which the three cannot disagree.
 *
 * `tone` names the colour family rather than the classes, so the chip and the
 * matching row badge are coloured from one decision (see AUDIT_TONE in
 * AuditPieces.tsx).
 */
export type AuditTone =
  | 'red'
  | 'indigo'
  | 'amber'
  | 'pink'
  | 'orange'
  | 'rose'
  | 'fuchsia'
  | 'violet'
  | 'sky'
  | 'teal';

export interface AuditFilterDefinition {
  id: AuditFilterId;
  /** The chip's text, and the same words the row badge and the button use. */
  label: string;
  /** What the chip is for, in a sentence — shown on hover and to assistive tech. */
  title: string;
  tone: AuditTone;
  matches: (n: TreeNode) => boolean;
  /**
   * Missing content the studio can write, or content that exists and looks wrong. The rail is
   * grouped by this.
   */
  group: 'missing' | 'review';
}

export const AUDIT_FILTERS: AuditFilterDefinition[] = [
  {
    id: 'emptyDotPoints',
    label: 'No Questions',
    title: 'Syllabus dot points with no question',
    tone: 'red',
    group: 'missing',
    matches: isEmptyDotPoint,
  },
  {
    id: 'missingRubrics',
    label: 'No Marking Guide',
    title: 'Questions with no marking guide to be marked against',
    tone: 'indigo',
    group: 'missing',
    matches: (n) => n.type === 'prompt' && n.stats.missingMarkingCriteria > 0,
  },
  {
    id: 'missingSamples',
    label: 'No Samples',
    title: 'Questions with no sample answer',
    tone: 'amber',
    group: 'missing',
    matches: needsSamples,
  },
  {
    id: 'missingOutcomes',
    label: 'No Outcomes',
    title: 'Questions with no syllabus outcome linked',
    tone: 'pink',
    group: 'missing',
    matches: needsOutcomes,
  },
  {
    id: 'questionWording',
    label: 'Question Wording',
    title:
      'Questions whose own wording breaks the question standard: two tasks in one, a verb in capitals, the dot point handed back as a question, a stimulus that is not printed, or a tag that names a different verb. Past HSC questions are left out.',
    tone: 'rose',
    group: 'review',
    matches: hasWordingProblem,
  },
  {
    id: 'lowQuality',
    label: 'Below Standard',
    title: `Questions that Check Quality scored under ${STANDARD_SCORE}, so at least one rule of the question standard is broken`,
    tone: 'fuchsia',
    group: 'review',
    matches: isBelowStandard,
  },
  {
    id: 'rubricNotDescending',
    label: 'Guide Format',
    title: 'Marking guides that are not mark bands from highest to lowest, one to a line',
    tone: 'orange',
    group: 'review',
    matches: hasNonStandardRubric,
  },
  {
    id: 'syllabusTerms',
    label: 'Syllabus Terms',
    title:
      'Questions whose Syllabus Terms list has fewer than six terms, carries something that is not a syllabus term, or leaves out a term its dot point is built on',
    tone: 'sky',
    group: 'review',
    matches: hasTermProblem,
  },
  {
    id: 'flagged',
    label: 'Flagged',
    title: 'Questions, or their sample answers, that a user reported',
    tone: 'amber',
    group: 'review',
    matches: isFlagged,
  },
  {
    id: 'exemplarMismatch',
    label: 'Exemplar Mismatch',
    title:
      'Questions with a sample answer out of step with the band it claims, such as a top-band answer that is far too short',
    tone: 'violet',
    group: 'review',
    matches: hasExemplarMismatch,
  },
];

const FILTER_BY_ID = new Map(AUDIT_FILTERS.map((f) => [f.id, f]));

export const auditFilter = (id: AuditFilterId): AuditFilterDefinition =>
  FILTER_BY_ID.get(id) as AuditFilterDefinition;

/** One thing wrong with a row, for its badge and for the panel that explains it. */
export interface RowProblem {
  filter: AuditFilterId;
  label: string;
  detail: string;
}

export const rowProblems = (n: TreeNode): RowProblem[] => {
  const problems: RowProblem[] = [];
  const add = (filter: AuditFilterId, detail: string, label = auditFilter(filter).label) =>
    problems.push({ filter, label, detail });

  if (isEmptyDotPoint(n)) add('emptyDotPoints', 'This dot point has no question yet.');
  if (n.type !== 'prompt') return problems;

  const prompt = n.dataRef as Prompt;
  if (isFlagged(n)) {
    const onQuestion = prompt.contentFlag?.status === 'open';
    const reason = onQuestion
      ? prompt.contentFlag?.reason
      : prompt.sampleAnswers?.find((sa) => sa.contentFlag?.status === 'open')?.contentFlag?.reason;
    add(
      'flagged',
      `A user reported ${onQuestion ? 'this question' : 'one of its sample answers'}${reason ? `: ${reason}` : '.'}`
    );
  }
  wordingProblems(n).forEach((p) => add('questionWording', p.detail, p.label));
  if (isBelowStandard(n))
    add('lowQuality', prompt.qualityNotes || `Check Quality scored it ${prompt.qualityScore}.`);
  if (auditFilter('missingRubrics').matches(n)) add('missingRubrics', 'It has no marking guide.');
  if (hasNonStandardRubric(n))
    add(
      'rubricNotDescending',
      'Its marking guide is not mark bands from highest to lowest, one to a line.'
    );
  if (needsSamples(n)) add('missingSamples', 'It has no sample answer.');
  if (needsOutcomes(n)) add('missingOutcomes', 'No syllabus outcome is linked.');
  if (hasTermProblem(n)) add('syllabusTerms', termProblemText(n));
  if (hasExemplarMismatch(n))
    add(
      'exemplarMismatch',
      'A sample answer is out of step with the band it claims. Read it, or use Re-mark Samples.'
    );
  return problems;
};

/** Does this node match the active filter? A null filter matches everything. */
export const matchesFilter = (node: TreeNode, filter: VisibilityFilter): boolean =>
  filter === null ? true : (FILTER_BY_ID.get(filter)?.matches(node) ?? true);

/** How many nodes in the tree each chip would show, in one pass over the map. */
export const countFilterMatches = (nodes: Iterable<TreeNode>): Record<AuditFilterId, number> => {
  const counts = Object.fromEntries(AUDIT_FILTERS.map((f) => [f.id, 0])) as Record<
    AuditFilterId,
    number
  >;
  for (const node of nodes) {
    for (const f of AUDIT_FILTERS) if (f.matches(node)) counts[f.id]++;
  }
  return counts;
};

/** A band opening a line: "4 marks", "- 4-5 marks", "• 9–10 marks". */
const BAND_AT_LINE_START = /^\s*[-•*]?\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*marks?/i;
/**
 * A band header found mid-line — "…investigation.4 marks: Provides…".
 *
 * The colon is required here and not at the start of a line, and the asymmetry
 * is deliberate. A line-initial number followed by "marks" is a band whatever
 * punctuation follows it ("5 marks - Provides…"), but mid-line the same words
 * appear in ordinary prose ("award 1 mark for each correct point"), and only a
 * header carries the colon. Without that the rule would flag guides whose band
 * descriptions happen to mention marks.
 */
const BAND_MID_LINE = /(\d+)(?:\s*[-–]\s*(\d+))?\s*marks?\s*:/gi;

const topOfBand = (match: RegExpMatchArray): number =>
  match[2] ? parseInt(match[2]) : parseInt(match[1]);

/**
 * A marking guide that is not descending mark bands, one per line.
 *
 * Three ways to fail, and the second is the one this missed for as long as it
 * existed. It read only the START of each line, so a guide whose bands run
 * together on ONE line — "…as demonstrated in the investigation.4 marks:
 * Provides an accurate analysis…3 marks: Describes…" — showed it exactly one
 * band, which cannot be out of order and cannot be absent. Nine of the shipped
 * guides were written that way. Every one of them reported as well-formed, so a
 * curator who could see the guide was wrong had nothing in the studio to press.
 *
 * Widening the scan to bands anywhere in the text flags all nine, and re-running
 * it over the 418 shipped guides changed no other verdict.
 */
export const isNonStandardRubric = (criteria: string | undefined): boolean => {
  if (!criteria || criteria.trim().length <= 25) return false; // Handled by missing logic

  const bands: number[] = [];
  let bandsRunTogether = false;

  for (const line of criteria.split('\n')) {
    const head = line.match(BAND_AT_LINE_START);
    if (head) bands.push(topOfBand(head));

    // Anything after the line's own opening band is a band that should have
    // started a line of its own.
    const rest = head ? line.slice(head[0].length) : line;
    BAND_MID_LINE.lastIndex = 0;
    let inline: RegExpExecArray | null;
    while ((inline = BAND_MID_LINE.exec(rest)) !== null) {
      bandsRunTogether = true;
      bands.push(topOfBand(inline));
    }
  }

  // Text, but nothing that reads as a mark band at all.
  if (bands.length === 0) return true;
  // Bands present, but not laid out as bands.
  if (bandsRunTogether) return true;
  // Laid out, but climbing rather than descending.
  if (bands.some((val, i) => i > 0 && val > bands[i - 1])) return true;
  // Laid out and descending, but not written as HSC marking-guideline
  // criteria ("Provides…", "Demonstrates…") — a lower-case fragment or a
  // passive description such as "one factor is identified".
  return guideStyleProblem(criteria) !== null;
};

/**
 * The library as an audit tree, grouped by faculty.
 *
 * Faculty is the top level because it is the unit a head teacher works in: the
 * ask that produced it was "let me fix all the science subjects at once", and
 * with courses at the top that meant ticking each one and hoping none was
 * missed. A faculty row selects its whole faculty in one click, rolls its
 * courses' coverage up into one figure, and collapses the rest of the library
 * out of the way while that faculty is being worked.
 *
 * Only faculties that actually have a course appear — an empty rail of the
 * eight NSW faculties would say nothing about this library — and they keep
 * `SUBJECT_AREAS` order rather than falling in import order, so a course
 * arriving does not reshuffle the tree under the cursor.
 */
export const buildAuditTree = (courses: Course[]): TreeNode[] => {
  const mapStats = (nodes: TreeNode[]): TreeNode['stats'] => {
    return nodes.reduce(
      (acc, node) => ({
        questions: acc.questions + node.stats.questions,
        samples: acc.samples + node.stats.samples,
        missingSamples: acc.missingSamples + node.stats.missingSamples,
        missingOutcomes: acc.missingOutcomes + node.stats.missingOutcomes,
        missingMarkingCriteria: acc.missingMarkingCriteria + node.stats.missingMarkingCriteria,
        rubricNotDescending: acc.rubricNotDescending + node.stats.rubricNotDescending,
        totalDotPoints: acc.totalDotPoints + node.stats.totalDotPoints,
        coveredDotPoints: acc.coveredDotPoints + node.stats.coveredDotPoints,
      }),
      {
        questions: 0,
        samples: 0,
        missingSamples: 0,
        missingOutcomes: 0,
        missingMarkingCriteria: 0,
        rubricNotDescending: 0,
        totalDotPoints: 0,
        coveredDotPoints: 0,
      }
    );
  };

  const buildCourse = (course: Course): TreeNode => {
    // Once per course, shared by every prompt node in it.
    const wallpaper = courseWideWords(
      (course.topics || []).flatMap((t) =>
        (t.subTopics || []).flatMap((st) => (st.dotPoints || []).map((dp) => dp.description))
      )
    );
    const topics = (course.topics || []).map((topic) => {
      /**
       * The outcome codes a question in THIS topic may legitimately carry.
       *
       * A Year 11 question linked to an HSC outcome is a link that needs
       * fixing, and the audit exists to find exactly that — its own linking
       * task narrows to the year, so what it flags here it can also repair.
       * Lenient, so a course that has never labelled its outcomes is audited
       * precisely as it was before the years were split.
       */
      const validCodes = new Set(outcomesForYear(course, yearOfTopic(topic)).map((o) => o.code));
      const subTopics = (topic.subTopics || []).map((st) => {
        const dotPoints = (st.dotPoints || []).map((dp) => {
          const verbInfo = extractCommandVerb(dp.description);
          const prompts = (dp.prompts || []).map((p) => {
            // 1. Outcomes
            const validOutcomes = Array.isArray(p.linkedOutcomes)
              ? p.linkedOutcomes.filter(
                  (o) => typeof o === 'string' && o.trim().length > 0 && validCodes.has(o)
                )
              : [];

            // 2. Marking guide
            const hasRubric =
              typeof p.markingCriteria === 'string' && p.markingCriteria.trim().length > 25;
            const rubricNonStd = isNonStandardRubric(p.markingCriteria);

            // 3. Samples
            const validSamples = Array.isArray(p.sampleAnswers)
              ? p.sampleAnswers.filter((sa) =>
                  sampleCountsAsAnswer(sa.answer, Number(p.totalMarks) || 0)
                )
              : [];

            return {
              id: p.id,
              parentId: dp.id,
              type: 'prompt' as NodeType,
              label: p.question,
              stats: {
                questions: 1,
                samples: validSamples.length,
                missingSamples: validSamples.length === 0 ? 1 : 0,
                missingOutcomes: validOutcomes.length === 0 ? 1 : 0,
                missingMarkingCriteria: !hasRubric ? 1 : 0,
                rubricNotDescending: rubricNonStd ? 1 : 0,
                totalDotPoints: 0,
                coveredDotPoints: 0,
              },
              dataRef: p,
              dotPointText: dp.description,
              headings: [st.name, topic.name],
              courseWideWords: wallpaper,
              path: {
                courseId: course.id,
                topicId: topic.id,
                subTopicId: st.id,
                dotPointId: dp.id,
                promptId: p.id,
              },
            };
          });

          return {
            id: dp.id,
            parentId: st.id,
            type: 'dotPoint' as NodeType,
            label: dp.description,
            children: prompts,
            stats: {
              questions: prompts.length,
              samples: prompts.reduce((sum, p) => sum + p.stats.samples, 0),
              missingSamples: prompts.reduce((sum, p) => sum + p.stats.missingSamples, 0),
              missingOutcomes: prompts.reduce((sum, p) => sum + p.stats.missingOutcomes, 0),
              missingMarkingCriteria: prompts.reduce(
                (sum, p) => sum + p.stats.missingMarkingCriteria,
                0
              ),
              rubricNotDescending: prompts.reduce((sum, p) => sum + p.stats.rubricNotDescending, 0),
              totalDotPoints: 1,
              coveredDotPoints: prompts.length > 0 ? 1 : 0,
            },
            verbInfo: verbInfo ? { term: verbInfo.term, tier: verbInfo.tier } : undefined,
            dataRef: dp,
            path: { courseId: course.id, topicId: topic.id, subTopicId: st.id, dotPointId: dp.id },
          };
        });

        return {
          id: st.id,
          parentId: topic.id,
          type: 'subTopic' as NodeType,
          label: st.name,
          children: dotPoints,
          stats: mapStats(dotPoints),
          dataRef: st,
          path: { courseId: course.id, topicId: topic.id, subTopicId: st.id },
        };
      });

      return {
        id: topic.id,
        parentId: course.id,
        type: 'topic' as NodeType,
        label: topic.name,
        children: subTopics,
        stats: mapStats(subTopics),
        dataRef: topic,
        path: { courseId: course.id, topicId: topic.id },
      };
    });

    return {
      id: course.id,
      parentId: facultyNodeId(subjectAreaOf(course)),
      type: 'course' as NodeType,
      label: course.name,
      children: topics,
      stats: mapStats(topics),
      dataRef: course,
      path: { courseId: course.id },
    };
  };

  const byArea = new Map<SubjectArea, Course[]>();
  courses.forEach((course) => {
    const area = subjectAreaOf(course);
    const bucket = byArea.get(area);
    if (bucket) bucket.push(course);
    else byArea.set(area, [course]);
  });

  return SUBJECT_AREAS.filter((area) => byArea.has(area)).map((area) => {
    const inArea = byArea.get(area) as Course[];
    const courseNodes = inArea.map(buildCourse);
    return {
      id: facultyNodeId(area),
      parentId: undefined,
      type: 'faculty' as NodeType,
      label: area,
      children: courseNodes,
      stats: mapStats(courseNodes),
      dataRef: { area, courses: inArea },
      path: {},
    };
  });
};
