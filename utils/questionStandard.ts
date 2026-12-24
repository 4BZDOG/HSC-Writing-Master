import type { Prompt, PromptVerb } from '../types';
import {
  commandTermsList,
  getCommandTermInfo,
  leadingCommandVerb,
  minimumTierForMarks,
} from '../data/commandTerms';
import { createKeywordRegex } from './renderUtils';

/**
 * What this project expects of a question, in one place.
 *
 * The standard was written down four times (the authoring brief for the shipped courses, the
 * seed-data playbook, the exam profiles and `GoldStandard.md`), and no AI prompt carried any of
 * it. The quality check sent the model a bare question and asked for a score out of 100, so the
 * score was the model's own taste. Here it is once, in the two forms the app needs: rules for
 * every prompt that writes, checks or mends a question, and the part a rule can check without AI.
 *
 * The figures behind the rules are from the 2,358 NESA questions and 6,193 app-written ones in
 * `public/courseData` (24 December 2026).
 */

/** Sciences whose questions are answered in words. Health and computing courses are not among them. */
const isWrittenScience = (courseName: string): boolean =>
  /biolog|chemistr|physics|science|investigat/i.test(courseName) &&
  !/health|movement|comput/i.test(courseName);

/** The standard, as rules for an AI prompt. The course decides whether calculation is ruled out. */
export const buildQuestionStandard = (courseName: string): string =>
  [
    'THE QUESTION STANDARD (every rule applies):',
    '- ONE TASK. The question asks for one thing, led by its command verb. A second instruction may support that verb ("…, using ONE example") but never asks for more than it does: "Define X and explain Y" is an Explain question.',
    '- THE VERB is used in its NESA sense, in sentence case as NESA prints it ("Describe the…", never "DESCRIBE the…"), and is normally the first word.',
    '- THE DOT POINT. The question tests its syllabus dot point and nothing outside it. It does not hand the dot point’s wording back as a question; it gives the student something to do with that content.',
    '- THE MARKS. There is enough to say for every mark, and no more than a strong student could write in the time.',
    '- THE LENGTH. One sentence of about 10 to 30 words. Data, code, lists and extracts go in the scenario.',
    '- COMPLETE. A question that mentions an extract, a table, a source or "this business" prints it in the scenario. A scenario is there only if the answer has to use it.',
    '- TRUE. The syllabus content is right, and nothing invented is presented as real: an invented scenario begins "Hypothetical:".',
    '- FAIR. It has one clear reading, gives none of the answer away, and never mentions marks, bands or word counts.',
    '- WRITTEN. It can be answered in writing, without a computer, a drawing or a lookup.' +
      (isWrittenScience(courseName)
        ? ' In this course it needs no calculation either: numbers may set the scene, but the answer is reasoning in words.'
        : ''),
    '- PLAIN. Formal, plain British/Australian English, with no filler.',
  ].join('\n');

export type QuestionProblemId =
  | 'shoutedVerb'
  | 'secondTask'
  | 'restatesDotPoint'
  | 'longQuestion'
  | 'missingStimulus'
  | 'spelling'
  | 'marksInQuestion'
  | 'verbTag';

export interface QuestionProblem {
  id: QuestionProblemId;
  /** A few words for a list or a badge. */
  label: string;
  /** What is wrong with this question, for the curator and for the AI that mends it. */
  detail: string;
}

/** The question without its code, where a capitalised word is not a command and `color` is CSS. */
const proseOf = (question: string): string =>
  question.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Compiled on first use: this module must not read the verb table while it is still loading.
let shouted: RegExp | null = null;
const shoutedVerb = (): RegExp => {
  if (!shouted) {
    const terms = commandTermsList.map((t) => escape(t.term)).sort((a, b) => b.length - a.length);
    shouted = new RegExp(`\\b(?:${terms.join('|')})\\b`, 'g');
  }
  return shouted;
};

let laterTasks: { term: PromptVerb; tier: number; pattern: RegExp }[] | null = null;
const laterTaskPatterns = () => {
  laterTasks ??= commandTermsList
    // Below Tier 3 a second instruction only supports the first ("…, and state the purpose of each").
    .filter((t) => t.tier >= 3)
    .map((t) => {
      const verb = escape(t.term.toLowerCase());
      return {
        term: t.term,
        tier: t.tier,
        // A new clause ("…, and explain", "… . Justify"), or a bare "and explain why". Anything
        // looser reads "how historians select and interpret evidence" as an instruction.
        pattern: new RegExp(
          `(?:[,;]\\s+and|[.;?]|[,;]\\s+then)\\s+(?:then\\s+|briefly\\s+)?${verb}\\b(?!\\s+of\\b)|` +
            `\\band\\s+(?:then\\s+|briefly\\s+)?${verb}\\s+(?:why|how|what|whether|which|one|your|each|its|for)\\b`,
          'i'
        ),
      };
    })
    .sort((a, b) => b.tier - a.tier);
  return laterTasks;
};

/**
 * The most demanding verb a question goes on to ask for, when it asks for more than the verb it
 * is tagged with. The tag sets the highest band the answer can reach, so "Define hyperinflation
 * and explain how it challenged the Republic" caps a full answer at what a definition earns.
 * None of the 1,443 NESA questions that open with a command verb does this.
 */
export const higherSecondTask = (question: string, verb: PromptVerb): PromptVerb | null => {
  const prose = proseOf(question);
  const { tier } = getCommandTermInfo(verb);
  return laterTaskPatterns().find((t) => t.tier > tier && t.pattern.test(prose))?.term ?? null;
};

const COMMON_WORDS = new Set(
  'the a an of and or to in for on with by as at from is are be this that these those their its it into how what why which using use used'.split(
    ' '
  )
);
const contentWords = (text: string): Set<string> =>
  new Set(
    (text.toLowerCase().match(/[a-z]+/g) ?? ([] as string[])).filter(
      (w) => w.length > 2 && !COMMON_WORDS.has(w)
    )
  );

let openingWords: Set<string> | null = null;
/** True for the first word of any command verb: "explain", or the "account" of "account for". */
const isCommandVerb = (word: string): boolean => {
  openingWords ??= new Set(commandTermsList.map((t) => t.term.toLowerCase().split(' ')[0]));
  return openingWords.has(word);
};

/** NESA's longest 1 per cent of questions start here, once printed lists and code are set aside. */
const LONG_QUESTION_WORDS = 50;

/** A question that points at something printed. "This" plus a noun counts only for a case. */
const POINTS_AT_STIMULUS =
  /\b(?:the|this) (?:extract|excerpt|stimulus|scenario|table|graph|diagram|passage|poem|map|figure|image)\b|\b(?:source|table|figure) (?:[A-H]|\d+)\b|\bthis (?:business|company|organisation|economy|athlete|student|patient)\b|\b(?:shown|described|provided|printed) (?:below|above)\b/i;

const US_SPELLING =
  /\b(?:analyz\w*|colors?|colored|organiz\w*|behaviors?|favor(?:s|ed|able)?|summariz\w*|recogniz\w*|prioritiz\w*|optimiz\w*|utiliz\w*|minimiz\w*|maximiz\w*|emphasiz\w*|labor|centers?|defense)\b/;

const MARKS_IN_QUESTION = /\(\s*\d+\s*marks?\s*\)|\bBand\s*[1-6]\b/i;

/**
 * `createKeywordRegex` expands a term into its morphological variants and
 * compiles an alternation — real work, and it was being done once per prompt on
 * every rebuild of the tree, which is once per completed batch task. There are
 * about thirty distinct command verbs in the whole library, so the answer is
 * cached by verb.
 *
 * The `g` flag is dropped rather than carried: a global regex keeps `lastIndex`
 * between calls, so a shared instance would return alternating answers for the
 * same input. That is exactly why the call site used to rebuild the regex each
 * time; without `g` there is no state to share and the cache is safe.
 */
const verbTestCache = new Map<string, RegExp | null>();

const verbTestRegex = (verb: string): RegExp | null => {
  const cached = verbTestCache.get(verb);
  if (cached !== undefined) return cached;
  const source = createKeywordRegex([verb]);
  const compiled = source ? new RegExp(source.source, source.flags.replace(/g/g, '')) : null;
  verbTestCache.set(verb, compiled);
  return compiled;
};

/**
 * True when a question's recorded verb is a mistag: the question opens with a
 * different command verb, and that verb is one the length calls for.
 *
 * A tagged verb found anywhere in the question is never a mistag. Otherwise the
 * question must lead with a command verb (`leadingCommandVerb`), the tag must
 * differ from it, and the verb must reach the length floor. The floor is why a
 * 20-mark "Analyse how…" tagged DISCUSS is deliberate: a question of 15 marks or
 * more must carry Tier 5, and ANALYSE is Tier 4 (see `minimumTierForMarks`), so
 * the tag is the floor's stand-in, not a mistake. A verbless exam stem ("To what
 * extent…", "In what ways…") is never flagged: the playbook stores the nearest
 * verb for those.
 *
 * Twelve shipped questions had a tag their own text never used. Five that open with
 * "Analyse" were tagged CLARIFY, a Tier 2 verb, so a full-mark answer could reach Band 2
 * and no further. The test uses the same matcher that colours the verb in the question, so
 * the check and the colour cannot disagree.
 */
export const verbIsMistagged = (question: string, tag: string, totalMarks: number): boolean => {
  const regex = verbTestRegex(tag);
  if (regex && regex.test(question)) return false;
  const lead = leadingCommandVerb(question);
  if (!lead || lead.term.toLowerCase() === tag.toLowerCase()) return false;
  return lead.tier >= minimumTierForMarks(totalMarks);
};

/**
 * What a rule can see is wrong with a question's wording. A past HSC question's wording is NESA's
 * own, so only its verb tag, which is this library's, is checked.
 */
export const questionProblems = (
  prompt: Pick<
    Prompt,
    'question' | 'scenario' | 'scenarioImage' | 'verb' | 'totalMarks' | 'isPastHSC'
  >,
  dotPointText = ''
): QuestionProblem[] => {
  const question = prompt.question?.trim() ?? '';
  if (!question) return [];
  const problems: QuestionProblem[] = [];
  const add = (id: QuestionProblemId, label: string, detail: string) =>
    problems.push({ id, label, detail });

  // Which verb governs a two-part question ("Convert this length … and justify …") is a
  // marker's call, so this is only ever proposed.
  if (prompt.verb && verbIsMistagged(question, prompt.verb, Number(prompt.totalMarks) || 0))
    add(
      'verbTag',
      'Wrong verb tag',
      `It opens with ${leadingCommandVerb(question)?.term} but is tagged ${prompt.verb}. The tag sets the highest band an answer can reach.`
    );
  if (prompt.isPastHSC) return problems;

  const prose = proseOf(question);

  const capitals = prose.match(shoutedVerb());
  if (capitals)
    add(
      'shoutedVerb',
      'Verb in capitals',
      `NESA writes the verb in sentence case, so ${capitals[0]} should be ${capitals[0].toLowerCase()}.`
    );

  const second = higherSecondTask(question, prompt.verb);
  if (second)
    add(
      'secondTask',
      'Two tasks',
      `It is tagged ${prompt.verb} but goes on to ask the student to ${second.toLowerCase()}, which is a more demanding task. The tag limits the band a full answer can reach.`
    );

  const words = contentWords(prose);
  // The command verb is the question's own, whatever follows it.
  const opening = prose.toLowerCase().match(/[a-z]+/)?.[0];
  if (opening && isCommandVerb(opening)) words.delete(opening);
  const syllabus = contentWords(dotPointText);
  const shared = [...words].filter((w) => syllabus.has(w)).length;
  if (words.size >= 5 && shared / words.size >= 0.9)
    add(
      'restatesDotPoint',
      'Repeats the dot point',
      'It hands the syllabus dot point back as a question, almost word for word, instead of giving the student something to do with it.'
    );

  const count = prose.split(/\s+/).filter(Boolean).length;
  if (count > LONG_QUESTION_WORDS && !question.includes('\n'))
    add(
      'longQuestion',
      'Too long',
      `It runs to ${count} words. NESA's questions are usually 10 to 30; details belong in the scenario.`
    );

  if (POINTS_AT_STIMULUS.test(prose) && !prompt.scenario?.trim() && !prompt.scenarioImage)
    add(
      'missingStimulus',
      'Nothing printed',
      'It refers to something the student is meant to read, and the question has no scenario or image.'
    );

  const american = `${prose} ${proseOf(prompt.scenario ?? '')}`.match(US_SPELLING);
  if (american) add('spelling', 'American spelling', `"${american[0]}" is an American spelling.`);

  if (MARKS_IN_QUESTION.test(prose))
    add('marksInQuestion', 'Mentions marks', 'The wording mentions its marks or a band.');

  return problems;
};

/**
 * Puts a capitalised command verb into sentence case. The one wording fault that needs no
 * judgement, so it is mended without AI. Code is left alone.
 */
export const lowerShoutedVerbs = (question: string): string =>
  question
    .split(/(```[\s\S]*?```|`[^`]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(shoutedVerb(), (verb, offset: number, whole: string) => {
            const before = whole.slice(0, offset).trimEnd();
            const opens = (i === 0 && !before) || /[.?!:]$/.test(before);
            const lower = verb.toLowerCase();
            return opens ? lower[0].toUpperCase() + lower.slice(1) : lower;
          })
    )
    .join('');

/** The verb a question should be tagged with, when mending it may change the tag. */
export const verbForRepair = (prompt: Pick<Prompt, 'question' | 'verb'>): PromptVerb =>
  higherSecondTask(prompt.question, prompt.verb) ?? prompt.verb;
