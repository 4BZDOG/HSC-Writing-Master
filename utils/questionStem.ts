// The question stem's split into an ask and a body, shared by every surface that
// draws a stem as a heading. Pure: no React, so it can be unit tested directly.

/**
 * A stem split into its ask and its body. `head` is the heading's text, or null
 * when there is none; `body` is what is drawn beneath it, or null.
 *
 * A structured stem (2026 SE Q28's inputs and worked examples, a Business
 * Studies report's "In your report:" bullets) takes its first line as the ask,
 * which keeps the heading's size and weight, and draws the rest as body text: a
 * list or a code block is far easier to read at body weight than at heading
 * weight. Any other stem is all head, as it always was, including one of two or
 * three plain lines: there the instruction is often the second line ("A cell in
 * WasteUnits is empty. / Describe an error…"), and body weight would demote it.
 * A stem that opens with a code fence has no ask line, so it stays all head (a
 * div in the heading role, see `QuestionHeading`).
 */
export const STRUCTURED_BODY = /^\s*(?:[-*•–◊]|\d+\.)\s|^\s*```|^\s*\|/m;

export const splitQuestionStem = (
  question: string
): { head: string | null; body: string | null } => {
  const trimmed = question.trim();
  const match = trimmed.match(/^([^\n]*)\n([\s\S]*)$/);
  if (!match || /^```/.test(trimmed) || !STRUCTURED_BODY.test(match[2])) {
    return { head: trimmed, body: null };
  }
  // Drop only the blank lines between the ask and the body, so a code block's
  // own indentation survives.
  const body = match[2].replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
  return { head: match[1].trimEnd(), body: body || null };
};
