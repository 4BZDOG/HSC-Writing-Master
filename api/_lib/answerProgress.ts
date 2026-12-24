/**
 * Reads an AI answer while it is still being written, so a waiting student can be told how
 * far it has got and be given the marking before the improved answer after it is finished.
 *
 * The app asks for JSON, and the marker writes it in the order of the schema: the mark and
 * the feedback, then `criteria`, then `revisedAnswer`. So the moment the `revisedAnswer` key
 * opens, everything before it is a complete marking. This only ever reports what has been
 * written. The finished answer is still the one that is saved, charged for and shown.
 */

export interface AnswerProgress {
  /** The criteria finished so far. */
  criteria: number;
  /** Words written so far of the improved answer. 0 until it starts. */
  words: number;
  /** The improved answer has started. */
  rewriting: boolean;
}

export interface AnswerReader {
  /** Takes the next piece of the answer. */
  push: (chunk: string) => void;
  progress: () => AnswerProgress;
  /**
   * The marking as a JSON object without the improved answer, once that is all written.
   * Null before then, and when the answer did not come in the expected order.
   */
  marking: () => string | null;
}

/** Counts the words of a raw JSON string body, whose line breaks are written as escapes. */
const countWords = (raw: string): number =>
  raw
    .replace(/\\[nrt]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;

/**
 * Reads any answer but a marking, prose or JSON, for the number of words written so far. Key
 * names are not words anyone reads, so they are left out.
 */
export const createWordReader = (): AnswerReader => {
  let text = '';
  let counted = 0;
  let words = 0;
  return {
    push: (chunk) => {
      text += chunk;
    },
    progress: () => {
      // Counting reads the whole answer again, so it waits for a few words' worth of news.
      if (text.length >= counted + 30) {
        counted = text.length;
        words = countWords(
          text.replace(/"[^"\\\n]*"\s*:/g, ' ').replace(/[{}[\]",`]|(?<!\S)[-*#|:]+(?!\S)/g, ' ')
        );
      }
      return { criteria: 0, words, rewriting: false };
    },
    marking: () => null,
  };
};

/** Reads a marking, whose improved answer is `revisedAnswer`. */
export const createMarkingReader = (): AnswerReader => {
  let text = '';
  let at = 0;
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let stringStart = 0;
  // At the top level, a string is a key until its colon and a value after it.
  let expectKey = true;
  let key = '';
  let criteria = 0;
  let rewriteAt = -1;
  // Where the improved answer's own text begins and, once it closes, ends.
  let wordsFrom = -1;
  let wordsTo = -1;

  const endOfString = (end: number): void => {
    if (depth === 1 && expectKey) {
      key = text.slice(stringStart + 1, end);
      if (key === 'revisedAnswer') rewriteAt = stringStart;
      return;
    }
    if (wordsFrom === stringStart + 1) wordsTo = end;
  };

  const step = (char: string, i: number): void => {
    if (escaped) {
      escaped = false;
    } else if (inString) {
      if (char === '\\') escaped = true;
      else if (char === '"') {
        inString = false;
        endOfString(i);
      }
    } else if (char === '"') {
      inString = true;
      stringStart = i;
      // The first string value inside the rewrite is its text (`text` comes first in the schema).
      const isKey = depth === 1 ? expectKey : /[{,]\s*$/.test(text.slice(Math.max(0, i - 40), i));
      if (rewriteAt !== -1 && wordsFrom === -1 && !isKey) wordsFrom = i + 1;
    } else if (char === '{' || char === '[') {
      depth++;
    } else if (char === '}' || char === ']') {
      depth--;
      if (char === '}' && depth === 2 && key === 'criteria') criteria++;
    } else if (depth === 1 && char === ':') {
      expectKey = false;
    } else if (depth === 1 && char === ',') {
      expectKey = true;
    }
  };

  return {
    push: (chunk) => {
      text += chunk;
      if (start === -1) {
        start = text.indexOf('{');
        if (start === -1) return;
        at = start;
      }
      for (; at < text.length; at++) step(text[at], at);
    },
    progress: () => ({
      criteria,
      rewriting: rewriteAt !== -1,
      words:
        wordsFrom === -1
          ? 0
          : countWords(text.slice(wordsFrom, wordsTo === -1 ? text.length : wordsTo)),
    }),
    marking: () => {
      if (rewriteAt === -1) return null;
      const written = `${text.slice(start, rewriteAt).replace(/,\s*$/, '')}}`;
      try {
        const value = JSON.parse(written) as { overallMark?: unknown; criteria?: unknown };
        // An answer that opened with the rewrite has no marking in front of it to give.
        return value.overallMark !== undefined && Array.isArray(value.criteria) ? written : null;
      } catch {
        return null;
      }
    },
  };
};
