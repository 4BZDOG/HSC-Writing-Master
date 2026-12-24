import type { Prompt, PromptVerb } from '../../../types';

/**
 * Changes the studio proposes to words that are already in the library, waiting for a curator.
 *
 * Filling a gap (a missing guide, a missing outcome) saves straight away, because there is
 * nothing to lose. Rewording a question, retagging its verb or rewriting a guide replaces
 * something a person may have written, so it waits here and is shown beside what it replaces.
 *
 * Both records are kept on this device: a suggestion has been paid for, and a reload should not
 * throw it away.
 */
export interface Suggestion {
  promptId: string;
  before: SuggestionText;
  after: Partial<SuggestionText>;
  /** Why, in the AI's words. */
  reasons: string[];
  /** What the app's own checks still find wrong with the new wording. */
  remaining: string[];
}

export interface SuggestionText {
  question: string;
  scenario: string;
  verb: PromptVerb;
  markingCriteria: string;
}

export const textOf = (prompt: Prompt): SuggestionText => ({
  question: prompt.question,
  scenario: prompt.scenario ?? '',
  verb: prompt.verb,
  markingCriteria: prompt.markingCriteria ?? '',
});

/** False once what it would replace, or the question it was written for, has changed. */
export const isCurrent = (suggestion: Suggestion, prompt: Prompt): boolean => {
  const now = textOf(prompt);
  const relied = ['question', ...Object.keys(suggestion.after)] as (keyof SuggestionText)[];
  return relied.every((key) => now[key] === suggestion.before[key]);
};

const SUGGESTIONS_KEY = 'hsc.contentAudit.suggestions.v1';
const KEPT_KEY = 'hsc.contentAudit.keptWording.v1';

const read = (key: string): unknown => {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};

/** A browser with storage off or full still runs the studio; it only forgets on a reload. */
const write = (key: string, value: unknown, empty: boolean): void => {
  try {
    if (empty) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* the copy in memory still works for this session */
  }
};

export const readSuggestions = (): Suggestion[] => {
  const stored = read(SUGGESTIONS_KEY);
  return Array.isArray(stored)
    ? stored.filter(
        (s): s is Suggestion => !!s && typeof s.promptId === 'string' && !!s.before && !!s.after
      )
    : [];
};

export const writeSuggestions = (all: Iterable<Suggestion>): void => {
  const list = [...all];
  write(SUGGESTIONS_KEY, list, list.length === 0);
};

/**
 * Questions a curator has read and kept as they are, with the wording they kept. The rules that
 * find wording faults are rules of thumb, so without this a question that is fine would be listed,
 * and paid for again, on every run. Editing the question puts it back under the checks.
 */
let kept: Map<string, string> | null = null;
const keptWording = (): Map<string, string> => {
  if (!kept) {
    const stored = read(KEPT_KEY);
    kept = new Map(
      stored && typeof stored === 'object' && !Array.isArray(stored)
        ? (Object.entries(stored) as [string, string][])
        : []
    );
  }
  return kept;
};

export const isKept = (prompt: Prompt): boolean => keptWording().get(prompt.id) === prompt.question;

export const keepWording = (prompt: Prompt): void => {
  const all = keptWording();
  all.set(prompt.id, prompt.question);
  write(KEPT_KEY, Object.fromEntries(all), false);
};
