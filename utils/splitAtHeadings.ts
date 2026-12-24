export interface TopicStart {
  name: string;
  /** The topic's opening words, copied from the text. */
  startsWith: string;
}

/** Fewer words than this could sit anywhere in a syllabus. */
const FEWEST_WORDS = 3;

/**
 * Where a topic's opening words sit in the text, or null when they are not there or are there
 * twice. Only the words have to match: a copy may drop a bullet or change the spacing. When the
 * copy goes wrong part way, the words before that point are enough if they are still unique.
 */
const placeOf = (text: string, startsWith: string): number | null => {
  const words = startsWith.match(/[\p{L}\p{N}]+/gu) ?? [];
  for (let n = words.length; n > 0 && n >= Math.min(FEWEST_WORDS, words.length); n -= 1) {
    const pattern = words.slice(0, n).join('[^\\p{L}\\p{N}]+');
    const found = [
      ...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'gu')),
    ];
    if (found.length > 1) return null;
    if (found.length === 1) {
      // Take the heading's own marker ("## ", "- ") with it.
      const line = text.lastIndexOf('\n', found[0].index - 1) + 1;
      return /[\p{L}\p{N}]/u.test(text.slice(line, found[0].index)) ? found[0].index : line;
    }
  }
  return null;
};

/**
 * Cuts a text into topics where a reader says each one starts. The reader gives the opening
 * words, not the text, so nothing has to be copied out and nothing can be reworded.
 *
 * Returns null when any start cannot be placed for certain (a contents list repeats every
 * heading) or they are out of order. Anything before the first topic stays with it, so no
 * pasted text disappears.
 */
export const splitAtHeadings = (
  text: string,
  starts: readonly TopicStart[]
): { name: string; content: string }[] | null => {
  const cuts: number[] = [];
  for (const { startsWith } of starts) {
    const at = placeOf(text, startsWith);
    if (at === null || (cuts.length > 0 && at <= cuts[cuts.length - 1])) return null;
    cuts.push(at);
  }
  return starts.map(({ name }, i) => ({
    name: name.trim() || 'Untitled Topic',
    content: text.slice(i === 0 ? 0 : cuts[i], cuts[i + 1]).trim(),
  }));
};
