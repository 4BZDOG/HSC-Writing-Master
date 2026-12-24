import type { SampleAnswer } from '../types';

/**
 * How many samples go to the marker. Most questions hold three. The exceptions are a question
 * the paper sets once per prescribed text, which holds a ladder for every text (forty-two
 * answers on one English question), and a question whose saved rewrites have piled up.
 */
export const MAX_REFERENCE_SAMPLES = 6;

type Reference = Pick<SampleAnswer, 'mark' | 'prescribedText' | 'derivedFromStudent'>;

const plainQuotes = (s: string): string => s.replace(/[\u2018\u2019]/g, "'");
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * How often an answer names a text. A two-word name counts by its last word, because a
 * student writes "Slessor", not "Kenneth Slessor". Capitals matter: "Feed" is a novel and
 * "feed" is not.
 */
const mentions = (answer: string, text: string): number => {
  const words = text.split(/\s+/);
  const name = words.length === 2 ? words[1] : text;
  return (answer.match(new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g')) ?? []).length;
};

/** The samples on the text this answer is about, or all of them when it names none. */
const onTheSameText = <T extends Reference>(samples: T[], answer: string): T[] => {
  const written = plainQuotes(answer);
  let best: { text: string; count: number } | null = null;
  for (const text of new Set(samples.map((s) => s.prescribedText))) {
    if (!text) continue;
    const count = mentions(written, plainQuotes(text));
    if (count > (best?.count ?? 0)) best = { text, count };
  }
  return best ? samples.filter((s) => s.prescribedText === best.text) : samples;
};

/**
 * The samples a marker is shown beside an answer: on the same prescribed text where the
 * question has several, and spread over the marks, lowest first. Where one mark has more than
 * it needs, an answer written as a sample goes ahead of a rewrite of a student's own.
 */
export const referenceSamplesFor = <T extends Reference>(
  samples: readonly T[],
  answer: string,
  limit: number = MAX_REFERENCE_SAMPLES
): T[] => {
  // Copied: these are read-only props from Immer.
  const sorted = [...samples].sort((a, b) => a.mark - b.mark);
  if (sorted.length <= limit) return sorted;

  const byMark = new Map<number, T[]>();
  for (const sample of onTheSameText(sorted, answer)) {
    byMark.set(sample.mark, [...(byMark.get(sample.mark) ?? []), sample]);
  }
  const levels = [...byMark.values()].map((level) =>
    level.sort((a, b) => Number(!!a.derivedFromStudent) - Number(!!b.derivedFromStudent))
  );

  // More marks than places: evenly spaced, always with the lowest and the highest.
  if (levels.length > limit) {
    return Array.from(
      { length: limit },
      (_, i) => levels[Math.round((i * (levels.length - 1)) / (limit - 1))][0]
    );
  }
  const picked: T[] = [];
  for (let round = 0; picked.length < limit; round += 1) {
    const next = levels.flatMap((level) => level[round] ?? []);
    if (next.length === 0) break;
    picked.push(...next.slice(0, limit - picked.length));
  }
  return picked.sort((a, b) => a.mark - b.mark);
};
