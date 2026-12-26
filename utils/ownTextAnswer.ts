import type { Prompt } from '../types';
import { STORAGE_KEYS, safeGetItem, safeSetItem } from './storageUtils';

/**
 * Answering a past English extract question on a text the student studied.
 *
 * Some English parts print an extract (or screenshots, or a closing scene) from
 * one prescribed text and ask about it, so the library holds one question per
 * text (`hscText`). A student whose school set another text, or whose text has
 * since left the list, can still practise the question: they choose their own
 * passage from their own text. The paper's extract stays one tap away for a
 * student who studied the listed text.
 *
 * The question keeps the paper's stem. Only the parts that name the printed text
 * and its extract are worded for any text, here, rather than stored as a second
 * question on 41 prompts.
 */

interface OwnTextWording {
  /** The paper's stem, for every part of one set. */
  test: RegExp;
  /** The same question, for a text the student studied and a passage they choose. */
  question: string;
}

const WORDINGS: readonly OwnTextWording[] = [
  {
    // Advanced 2020, Module B: an excerpt or screenshots from each text.
    test: /^In what ways (?:does this excerpt|do these screenshots) reflect the concerns and aesthetic qualities of /,
    question:
      'In what ways does a passage you choose from a text you have studied reflect the concerns and aesthetic qualities of that text? In your response, make close reference to the passage and to the text as a whole.',
  },
  {
    // Advanced 2021, Module A: an extract from each text of a pair.
    test: /^How do the extracts provided contribute to a broader textual conversation between the pair of prescribed texts/,
    question:
      'How do extracts you choose from a pair of texts you have studied contribute to a broader textual conversation between those texts? In your response, make close reference to an extract from each text and to both texts as a whole.',
  },
  {
    // Advanced 2022, Module A: an extract from one text of a pair.
    test: /^To what extent do the perspectives explored in .+ collide with those in /,
    question:
      'To what extent do the perspectives explored in one of a pair of texts you have studied collide with those in the other? In your response, make detailed reference to an extract you choose and to both texts.',
  },
  {
    // Advanced 2025, Module B: the closing paragraphs, stanza or scene of each text.
    test: /^In what ways (?:is|are) (?:this|these) closing .+ an effective resolution to the (?:narrative|poetic|dramatic) tensions explored in /,
    question:
      'In what ways is the ending of a text you have studied an effective resolution to the tensions it explores? In your response, make close reference to the ending and to the text as a whole. If you studied poetry, use the closing stanza of one poem and refer to at least ONE other poem.',
  },
  {
    // Standard 2022, Module B: an extract from each text.
    test: /^Analyse how the central ideas of .+ are explored through the distinctive qualities of the (?:text|poems)\./,
    question:
      'Analyse how the central ideas of a text you have studied are explored through its distinctive qualities. In your response, make detailed reference to a passage you choose and to the text as a whole. If you studied poetry, refer to at least TWO poems.',
  },
];

/** True for the wording this module puts in place of the paper's. */
export const isOwnTextWording = (question: string): boolean =>
  WORDINGS.some((w) => w.question === question);

/**
 * The question worded for any text, when this is a past extract question that a
 * student can answer on their own text. Null for every other question.
 */
export const ownTextQuestion = (
  prompt: Pick<Prompt, 'isPastHSC' | 'hscText' | 'question'>
): string | null => {
  if (!prompt.isPastHSC || !prompt.hscText) return null;
  return WORDINGS.find((w) => w.test.test(prompt.question))?.question ?? null;
};

const ASSESSED_ON = /Your answer will be assessed on how well you:[\s\S]*$/;

/** A printable practice question for the student's own text. */
export const ownTextPracticePrompt = <P extends Prompt>(prompt: P): P => {
  const question = ownTextQuestion(prompt);
  if (!question) return prompt;
  return {
    ...prompt,
    question,
    scenario: prompt.scenario?.match(ASSESSED_ON)?.[0],
    scenarioImage: undefined,
  };
};

/** The practice question with the marking context for the substituted extract. */
export const promptAnsweredOnOwnText = <P extends Prompt>(prompt: P): P => {
  const practice = ownTextPracticePrompt(prompt);
  if (practice === prompt) return prompt;
  const note =
    `On the paper this question prints an extract from ${prompt.hscText}. ` +
    'The student chose to answer it on a text they have studied instead, so the extract is not ' +
    'shown here: they choose their own passage from their own text and quote it in the response. ' +
    'Judge their close reference against the text they wrote on, and do not mark them down for ' +
    'not discussing the printed extract. Any benchmark samples answer the printed extract: use ' +
    'them to judge the quality of the writing, not its content.';
  return { ...practice, scenario: practice.scenario ? `${note}\n\n${practice.scenario}` : note };
};

const REMEMBERED = 200;

const chosen = (): string[] =>
  safeGetItem<string[]>(STORAGE_KEYS.OWN_TEXT_QUESTIONS, [], (v) => Array.isArray(v));

/** Whether this reader answers the question on a text they studied. */
export const answersOnOwnText = (promptId: string): boolean => chosen().includes(promptId);

export const setAnswersOnOwnText = (promptId: string, on: boolean): void => {
  const rest = chosen().filter((id) => id !== promptId);
  safeSetItem(
    STORAGE_KEYS.OWN_TEXT_QUESTIONS,
    (on ? [promptId, ...rest] : rest).slice(0, REMEMBERED)
  );
};

/**
 * The question as this reader answers it: worded for their own text when they
 * chose that, otherwise as stored. What the marker and the rewrite are sent.
 */
export const promptAsAnswered = <P extends Prompt>(prompt: P): P =>
  answersOnOwnText(prompt.id) ? promptAnsweredOnOwnText(prompt) : prompt;
