import type { SampleAnswer } from '../types';

/** True when a sample has a mark this question can award and something to read. */
const isReadable = (sample: SampleAnswer | null | undefined, totalMarks: number): boolean => {
  if (!sample || typeof sample.mark !== 'number' || !Number.isFinite(sample.mark)) return false;
  if (sample.mark < 0 || sample.mark > totalMarks) return false;
  // A withheld answer arrives with no text on purpose: the panel shows its lock.
  return Boolean(sample.withheld) || (typeof sample.answer === 'string' && !!sample.answer.trim());
};

/**
 * Splits a question's sample answers into the ones the ladder can show and the ones it
 * cannot: a missing mark, a mark the question does not go up to (its total was lowered
 * after the answer was saved), or no text. An imported course can carry any of them.
 */
export const splitReadableSamples = (
  samples: readonly SampleAnswer[] | undefined,
  totalMarks: number
): { readable: SampleAnswer[]; unreadable: SampleAnswer[] } => {
  const readable: SampleAnswer[] = [];
  const unreadable: SampleAnswer[] = [];
  for (const sample of samples ?? []) {
    if (isReadable(sample, totalMarks)) readable.push(sample);
    else if (sample) unreadable.push(sample);
  }
  return { readable, unreadable };
};
