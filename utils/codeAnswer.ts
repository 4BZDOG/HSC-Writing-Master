import type { Prompt, SampleAnswer } from '../types';

/**
 * Whether a question is answered in code, for the writing card's code mode.
 *
 * The Software Engineering exam asks students to write Python, pseudocode or
 * SQL, and a proportional serif that eats indentation and autocorrects `print`
 * to `Print` is the wrong surface for it. Code mode sets the answer in
 * monospace and makes Tab and Enter indent.
 */

const FENCE = /^\s*```/m;

type CodeFields = Pick<Prompt, 'question' | 'scenario' | 'sampleAnswers'>;

/** The full-mark sample (the highest mark), or undefined when there are none. */
const topSample = (prompt: CodeFields) =>
  (prompt.sampleAnswers ?? []).reduce<SampleAnswer | undefined>(
    (best, s) => (!best || s.mark > best.mark ? s : best),
    undefined
  );

/** The question, its scenario or a sample shows code: offer the code-mode toggle. */
export const promptInvolvesCode = (prompt: CodeFields): boolean =>
  FENCE.test(prompt.question ?? '') ||
  FENCE.test(prompt.scenario ?? '') ||
  (prompt.sampleAnswers ?? []).some((s) => FENCE.test(s.answer ?? ''));

/** The full-mark answer is written in code: start in code mode. */
export const expectsCodeAnswer = (prompt: CodeFields): boolean =>
  FENCE.test(topSample(prompt)?.answer ?? '');

/** Four spaces: Python's indent, and NESA pseudocode's. */
export const CODE_INDENT = '    ';

/**
 * What Enter writes in code mode: a newline, the current line's indentation,
 * and one more step when the line opens a block (Python's `:`, or a pseudocode
 * line that starts a block such as `IF … THEN`, `WHILE`, `FOR`, `BEGIN`).
 */
export const codeNewline = (textBeforeCaret: string): string => {
  const line = textBeforeCaret.slice(textBeforeCaret.lastIndexOf('\n') + 1);
  const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
  const opens =
    /:\s*$/.test(line) || /^\s*(BEGIN|IF\b.*\bTHEN|ELSE|WHILE|FOR|REPEAT|CASEWHERE)\b/.test(line);
  return '\n' + indent + (opens ? CODE_INDENT : '');
};
