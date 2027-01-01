import type { SampleAnswer, SampleAuthorship } from '../types';
import type { AssistanceVerdict } from './attemptProgress';

/**
 * Who wrote a sample answer, in the words a student reads.
 *
 * A sample answer used to be labelled by `source` alone, which says who MARKED it
 * or where it came from, not who wrote it: a student's answer built from the AI's
 * improved version was saved as "Student", the same as one written unaided. A
 * sample saved from marking or improving now records its authorship, worked out
 * the way the attempt journal decides whether an attempt was the student's own
 * (judgeAssistance). Older samples carry none and are read from their source.
 */

/** Authorship as shown, with the official exemplar kept apart from the three. */
export type SampleOrigin = 'official' | SampleAuthorship;

/** At or above this share of AI wording, a student's marked answer is the AI's, not theirs. */
export const AI_ONLY_SHARE = 0.8;

/** The authorship to save on a student's marked answer, from the journal's verdict. */
export const authorshipOfMarked = (verdict: AssistanceVerdict): SampleAuthorship =>
  !verdict.assisted ? 'human' : verdict.aiShare >= AI_ONLY_SHARE ? 'ai' : 'ai-human';

export const originOf = (
  sample: Pick<SampleAnswer, 'source' | 'derivedFromStudent' | 'authorship'>
): SampleOrigin => {
  if (sample.source === 'HSC_EXEMPLAR') return 'official';
  if (sample.authorship) return sample.authorship;
  if (sample.source === 'USER') return 'human';
  return sample.derivedFromStudent ? 'ai-human' : 'ai';
};

export const ORIGIN_LABEL: Record<SampleOrigin, string> = {
  official: 'NESA sample',
  human: 'Human written',
  'ai-human': 'AI + human',
  ai: 'AI only',
};

/** The longer description, for a title or a screen reader. */
export const describeOrigin = (
  sample: Pick<SampleAnswer, 'source' | 'derivedFromStudent' | 'authorship'>
): string => {
  const origin = originOf(sample);
  if (origin === 'official') return 'A sample answer published by NESA';
  if (origin === 'human') return 'Written by a student without AI wording, and marked by the AI';
  if (origin === 'ai-human')
    return sample.source === 'USER'
      ? "A student's answer that uses wording from the AI's improved version, marked by the AI"
      : "A student's own answer, rewritten by the AI to reach a higher mark";
  return sample.source === 'USER'
    ? "Submitted by a student but almost all in the AI's wording"
    : 'Written by the AI from the question and the marking guide';
};

/**
 * The sentence an open sample answer carries about who wrote it. An answer with the
 * AI's wording in it also says that it can be wrong, because a student reads a marked
 * answer as a checked one and nobody has checked its facts.
 */
export const originNote = (
  sample: Pick<SampleAnswer, 'source' | 'derivedFromStudent' | 'authorship'>
): string => {
  const origin = originOf(sample);
  const note = `${describeOrigin(sample)}.`;
  return origin === 'ai' || origin === 'ai-human' ? `${note} It can contain mistakes.` : note;
};

/** True for a sample this device saved from a student's own marking or improving. */
export const isOwnSample = (sample: Pick<SampleAnswer, 'savedAt'>): boolean =>
  typeof sample.savedAt === 'number';

/** Reading order of the origins within one mark: the most trustworthy first. */
export const ORIGIN_ORDER: SampleOrigin[] = ['official', 'human', 'ai-human', 'ai'];
