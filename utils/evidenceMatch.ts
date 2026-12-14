import type { EvaluationCriterion } from '../types';

/**
 * Finding the marker's evidence in the student's response.
 *
 * The marker returns, per criterion, the passages its mark rests on. They are
 * asked for word for word, but a model drifts: case, curly quotes, doubled
 * spaces, a trailing full stop or an ellipsis. So each passage is matched on a
 * normalised copy of the response and mapped back to the original characters,
 * so the highlight lands on exactly what the student wrote. A passage that
 * still is not there is reported as not found rather than guessed at.
 */

/** One run of the response, and the criteria (by index) whose evidence covers it. */
export interface EvidenceSegment {
  text: string;
  start: number;
  end: number;
  /** Criterion indexes, ascending. Empty for text no criterion pointed at. */
  criteria: number[];
}

export interface EvidenceMap {
  /** The whole response, cut at every evidence boundary, in order. */
  segments: EvidenceSegment[];
  /** Per criterion: how many of its passages were found in the response. */
  found: number[];
  /** Per criterion: whether the marker gave evidence at all (`evidence` present). */
  asked: boolean[];
  /** Per criterion: the paragraph numbers (from 1) its passages sit in. */
  paragraphs: number[][];
  /** True when any passage was found, so the response is worth annotating. */
  any: boolean;
}

const fold = (ch: string): string => {
  if (/[‘’‚‛`´]/.test(ch)) return "'";
  if (/[“”„‟]/.test(ch)) return '"';
  if (/[–—−]/.test(ch)) return '-';
  return ch.toLowerCase();
};

/**
 * The response lowered, quotes and dashes folded and runs of whitespace
 * collapsed to one space, with the original index of every kept character.
 */
const normaliseWithMap = (text: string): { norm: string; map: number[] } => {
  let norm = '';
  const map: number[] = [];
  let lastSpace = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (!lastSpace) {
        norm += ' ';
        map.push(i);
        lastSpace = true;
      }
      continue;
    }
    norm += fold(ch);
    map.push(i);
    lastSpace = false;
  }
  return { norm, map };
};

const normalise = (text: string): string => normaliseWithMap(text).norm.trim();

/** Strips the wrapping a model puts on a quotation: quote marks, ellipses, end punctuation. */
const unwrap = (quote: string): string =>
  quote
    .trim()
    .replace(/^["'‘’“”(…]+|["'‘’“”)…]+$/g, '')
    .replace(/^\.{3}|\.{3}$/g, '')
    .replace(/[.,;:!?]+$/, '')
    .trim();

/** Shortest passage worth highlighting: below this a match is likely chance. */
const MIN_PASSAGE = 8;

/**
 * Locates one passage in the normalised response. Tries it whole, then without
 * its wrapping, then — for a passage the model joined from two places with an
 * ellipsis — the longest part.
 */
const locate = (norm: string, quote: string): [number, number] | null => {
  const candidates = [normalise(quote), normalise(unwrap(quote))];
  const parts = unwrap(quote)
    .split(/\s*(?:\.{3}|…)\s*/)
    .map((p) => normalise(p))
    .filter((p) => p.length >= MIN_PASSAGE)
    .sort((a, b) => b.length - a.length);
  if (parts.length > 1) candidates.push(parts[0]);
  for (const c of candidates) {
    if (c.length < MIN_PASSAGE) continue;
    const at = norm.indexOf(c);
    if (at >= 0) return [at, at + c.length];
  }
  return null;
};

/** Paragraph number (from 1) of each character: paragraphs are split by blank lines. */
const paragraphStarts = (answer: string): number[] => {
  const starts = [0];
  const re = /\n\s*\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answer))) starts.push(m.index + m[0].length);
  return starts;
};

const paragraphOf = (starts: number[], index: number): number => {
  let p = 0;
  while (p + 1 < starts.length && starts[p + 1] <= index) p++;
  return p + 1;
};

/**
 * Maps every criterion's evidence onto the response.
 *
 * Overlapping passages are allowed — one sentence can earn two criteria — so
 * the response is cut at every start and end, and each run lists all the
 * criteria that cover it.
 */
export const mapEvidence = (
  answer: string,
  criteria: Pick<EvaluationCriterion, 'evidence'>[]
): EvidenceMap => {
  const { norm, map } = normaliseWithMap(answer);
  const starts = paragraphStarts(answer);
  const ranges: { start: number; end: number; criterion: number }[] = [];
  const found = criteria.map(() => 0);
  const asked = criteria.map((c) => Array.isArray(c.evidence));
  const paragraphs = criteria.map(() => [] as number[]);

  criteria.forEach((c, ci) => {
    const seen = new Set<string>();
    for (const quote of c.evidence ?? []) {
      if (!quote || seen.has(quote)) continue;
      seen.add(quote);
      const hit = locate(norm, quote);
      if (!hit) continue;
      const start = map[hit[0]];
      const end = map[hit[1] - 1] + 1;
      ranges.push({ start, end, criterion: ci });
      found[ci]++;
      const para = paragraphOf(starts, start);
      if (!paragraphs[ci].includes(para)) paragraphs[ci].push(para);
    }
    paragraphs[ci].sort((a, b) => a - b);
  });

  const cuts = new Set<number>([0, answer.length]);
  ranges.forEach((r) => {
    cuts.add(r.start);
    cuts.add(r.end);
  });
  const points = [...cuts].sort((a, b) => a - b);
  const segments: EvidenceSegment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i];
    const end = points[i + 1];
    if (end <= start) continue;
    const covering = ranges.filter((r) => r.start <= start && r.end >= end).map((r) => r.criterion);
    segments.push({
      text: answer.slice(start, end),
      start,
      end,
      criteria: [...new Set(covering)].sort((a, b) => a - b),
    });
  }

  return { segments, found, asked, paragraphs, any: ranges.length > 0 };
};

/** One paragraph of the response, with its evidence runs clipped to it. */
export interface EvidenceParagraph {
  /** From 1, as the criteria cite it. */
  number: number;
  segments: EvidenceSegment[];
}

/**
 * The segments regrouped into paragraphs, so the response can be shown with a
 * number beside each one. The blank lines between paragraphs are dropped; a
 * run that crosses a paragraph break is split at it.
 */
export const paragraphsOf = (answer: string, evidence: EvidenceMap): EvidenceParagraph[] => {
  const bounds: [number, number][] = [];
  const re = /\n\s*\n/g;
  let from = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answer))) {
    bounds.push([from, m.index]);
    from = m.index + m[0].length;
  }
  bounds.push([from, answer.length]);

  return bounds
    .map(([start, end], i) => ({
      number: i + 1,
      segments: evidence.segments
        .filter((s) => s.end > start && s.start < end)
        .map((s) => {
          const a = Math.max(s.start, start);
          const b = Math.min(s.end, end);
          return { ...s, start: a, end: b, text: answer.slice(a, b) };
        }),
    }))
    .filter((p) => p.segments.some((s) => s.text.trim()));
};
