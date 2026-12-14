import type { Course, Prompt } from '../types';
import type { JournalAttempt } from '../services/attemptJournal';
import { criterionKey } from './attemptProgress';
import { formatVerbLabel } from './profileHistory';

/**
 * The figures behind the student's progress dashboard.
 *
 * Built from the attempt journal: every marked attempt on this device, with the
 * marker's whole result, the question it answered and whether the draft leaned on
 * AI wording. A question's standing is its latest attempt, so a student who
 * rewrote a 3/6 into a 5/6 is credited with the 5, and the journey between the
 * two shows under improvement rather than dragging the average down.
 *
 * Everything here is a pure function of the attempts and the loaded courses, so
 * it can be tested without a browser and recomputed whenever the journal moves.
 */

/** Where a question sits in the syllabus, as far as the loaded courses show it. */
export interface PromptPlace {
  prompt: Prompt;
  course: Course;
  topicName: string;
}

/** Index every question in the loaded courses by id. */
export const indexPrompts = (courses: Course[]): Map<string, PromptPlace> => {
  const byId = new Map<string, PromptPlace>();
  for (const course of courses) {
    for (const topic of course.topics ?? []) {
      for (const sub of topic.subTopics ?? []) {
        for (const dot of sub.dotPoints ?? []) {
          for (const prompt of dot.prompts ?? []) {
            if (!byId.has(prompt.id))
              byId.set(prompt.id, { prompt, course, topicName: topic.name });
          }
        }
      }
    }
  }
  return byId;
};

/** Marks awarded as a share of the question's total, 0–1. */
export const shareOf = (attempt: JournalAttempt): number =>
  attempt.totalMarks > 0
    ? Math.max(0, Math.min(1, attempt.result.overallMark / attempt.totalMarks))
    : 0;

/** One row of a "how am I going at X" table. */
export interface PerformanceRow {
  key: string;
  label: string;
  /** A second line under the label, such as the outcome's wording. */
  detail?: string;
  /** Questions in this group with at least one attempt. */
  questions: number;
  /** Average share of the marks on each question's latest attempt, 0–1. */
  share: number;
  /** Marks awarded and available across those latest attempts. */
  marks: number;
  available: number;
}

export interface Improvement {
  promptId: string;
  question: string;
  first: { mark: number; attemptNumber: number };
  latest: { mark: number; attemptNumber: number; assisted: boolean };
  totalMarks: number;
}

export interface RecurringWeakness {
  key: string;
  label: string;
  /** What to do about it, in a sentence. */
  advice: string;
  /** Different questions on which this cost marks, on the latest attempt. */
  questions: number;
  marksLost: number;
}

export interface Recommendation {
  kind: 'outcome' | 'verb' | 'value' | 'weakness';
  title: string;
  reason: string;
}

export interface AttemptSummary {
  id: string;
  promptId: string;
  question: string;
  at: string;
  mark: number;
  totalMarks: number;
  band: number;
  verb: string;
  assisted: boolean;
  attemptNumber: number;
}

export interface AssistanceSplit {
  independent: { attempts: number; share: number | null };
  assisted: { attempts: number; share: number | null };
}

/** One point on the improvement-over-time line: the running standing after a day's work. */
export interface TrendPoint {
  /** The day, as YYYY-MM-DD in local time. */
  day: string;
  /** Average share across every question attempted so far, using each one's latest attempt. */
  share: number;
  questions: number;
}

export interface StudentDashboard {
  attempts: number;
  questions: number;
  /** Average share across questions, on each one's latest attempt. */
  share: number;
  byOutcome: PerformanceRow[];
  byVerb: PerformanceRow[];
  byValue: PerformanceRow[];
  split: AssistanceSplit;
  weaknesses: RecurringWeakness[];
  recommendations: Recommendation[];
  recent: AttemptSummary[];
  best: AttemptSummary[];
  improvements: Improvement[];
  trend: TrendPoint[];
}

/**
 * The question-value bands the dashboard groups by. They follow how HSC papers
 * are written: short answers, the middle-length explanation questions, and the
 * extended responses that ask for a sustained argument.
 */
export const VALUE_GROUPS: ReadonlyArray<{ key: string; label: string; min: number; max: number }> =
  [
    { key: '1-3', label: '1–3 marks', min: 1, max: 3 },
    { key: '4-6', label: '4–6 marks', min: 4, max: 6 },
    { key: '7-9', label: '7–9 marks', min: 7, max: 9 },
    { key: '10+', label: '10 marks or more', min: 10, max: Infinity },
  ];

export const valueGroupOf = (totalMarks: number) =>
  VALUE_GROUPS.find((g) => totalMarks >= g.min && totalMarks <= g.max) ?? VALUE_GROUPS[0];

/**
 * What a marker's criterion is about, matched on its wording. Criteria are
 * written fresh for each question, so "Explains how the cause leads to the
 * effect" and "Relationship between factors" never share a key; the themes are
 * what lets the dashboard see that both are the same habit.
 */
export const THEMES: ReadonlyArray<{ key: string; label: string; advice: string; words: RegExp }> =
  [
    {
      key: 'examples',
      label: 'Using examples and evidence',
      advice: 'Back each point with a specific, named example and say how it supports the point.',
      words: /\b(example|examples|evidence|illustrat|support|case stud|specific|data|quot)/,
    },
    {
      key: 'relationships',
      label: 'Explaining cause and effect',
      advice:
        'Show how one thing leads to another: use "because", "which leads to" and "as a result" to link ideas.',
      words: /\b(cause|effect|relationship|link|connect|impact|consequence|why|how|leads?)\b/,
    },
    {
      key: 'judgement',
      label: 'Making and justifying a judgement',
      advice:
        'State a clear position early, weigh both sides, and finish with a reasoned conclusion.',
      words: /\b(judg|evaluat|assess|justif|argument|position|conclusion|weigh|critic|extent)/,
    },
    {
      key: 'terminology',
      label: 'Using subject terminology',
      advice: 'Use the syllabus terms accurately, and define a key term the first time you use it.',
      words: /\b(terminolog|terms?|vocabular|language|concepts?|definition|defin)/,
    },
    {
      key: 'structure',
      label: 'Structure and communication',
      advice:
        'Plan before writing: one idea per paragraph, opened by a topic sentence that answers the question.',
      words:
        /\b(structur|organis|organiz|logical|coheren|communicat|clear|sequenc|paragraph|written)/,
    },
    {
      key: 'knowledge',
      label: 'Accurate knowledge and understanding',
      advice: 'Check the facts and features the question names, and cover each part it asks about.',
      words:
        /\b(knowledge|understand|identif|features?|characteristics?|accura|describ|outline|aware)/,
    },
  ];

export const themeOf = (criterion: string) => {
  const text = criterion.toLowerCase();
  return THEMES.find((t) => t.words.test(text)) ?? null;
};

const dayOf = (iso: string): string => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const average = (values: number[]): number | null =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

const summarise = (a: JournalAttempt, place: PromptPlace | undefined): AttemptSummary => ({
  id: a.id,
  promptId: a.promptId,
  question: place?.prompt.question ?? 'A question no longer in the library',
  at: a.at,
  mark: a.result.overallMark,
  totalMarks: a.totalMarks,
  band: a.result.overallBand,
  verb: a.verb,
  assisted: a.assisted,
  attemptNumber: a.attemptNumber,
});

const groupRows = (
  latest: JournalAttempt[],
  keysOf: (a: JournalAttempt) => Array<{ key: string; label: string; detail?: string }>
): PerformanceRow[] => {
  const groups = new Map<string, PerformanceRow & { shares: number[] }>();
  for (const a of latest) {
    for (const { key, label, detail } of keysOf(a)) {
      const row = groups.get(key) ?? {
        key,
        label,
        detail,
        questions: 0,
        share: 0,
        marks: 0,
        available: 0,
        shares: [],
      };
      row.questions += 1;
      row.marks += a.result.overallMark;
      row.available += a.totalMarks;
      row.shares.push(shareOf(a));
      groups.set(key, row);
    }
  }
  return [...groups.values()].map(({ shares, ...row }) => ({
    ...row,
    share: average(shares) ?? 0,
  }));
};

/** Weakest first, so the table reads as a revision list; ties go to the group with more evidence. */
const weakestFirst = (a: PerformanceRow, b: PerformanceRow) =>
  a.share - b.share || b.questions - a.questions || a.label.localeCompare(b.label);

/** A group is weak enough to revise when it is below three quarters of the marks. */
export const REVISE_BELOW = 0.75;

export const buildDashboard = (attempts: JournalAttempt[], courses: Course[]): StudentDashboard => {
  const index = indexPrompts(courses);
  const oldestFirst = [...attempts].sort((a, b) => a.at.localeCompare(b.at));

  const byPrompt = new Map<string, JournalAttempt[]>();
  for (const a of oldestFirst) {
    const list = byPrompt.get(a.promptId) ?? [];
    list.push(a);
    byPrompt.set(a.promptId, list);
  }
  const latest = [...byPrompt.values()].map((list) => list[list.length - 1]);

  const outcomeText = (course: Course, code: string) =>
    course.outcomes?.find((o) => o.code === code)?.description;

  const byOutcome = groupRows(latest, (a) => {
    const place = index.get(a.promptId);
    const codes = place?.prompt.linkedOutcomes ?? [];
    return codes.map((code) => ({
      key: `${place!.course.id}:${code}`,
      label: code,
      detail: outcomeText(place!.course, code),
    }));
  }).sort(weakestFirst);

  const byVerb = groupRows(latest, (a) => [{ key: a.verb, label: formatVerbLabel(a.verb) }]).sort(
    weakestFirst
  );

  const byValue = groupRows(latest, (a) => {
    const g = valueGroupOf(a.totalMarks);
    return [{ key: g.key, label: g.label }];
  }).sort(
    (a, b) =>
      VALUE_GROUPS.findIndex((g) => g.key === a.key) -
      VALUE_GROUPS.findIndex((g) => g.key === b.key)
  );

  const independent = attempts.filter((a) => !a.assisted);
  const assisted = attempts.filter((a) => a.assisted);
  const split: AssistanceSplit = {
    independent: { attempts: independent.length, share: average(independent.map(shareOf)) },
    assisted: { attempts: assisted.length, share: average(assisted.map(shareOf)) },
  };

  // Recurring weaknesses: a theme that cost marks on two or more questions'
  // latest attempts. A criterion no theme fits is grouped by its own wording.
  const lost = new Map<string, RecurringWeakness & { prompts: Set<string> }>();
  for (const a of latest) {
    for (const c of a.result.criteria ?? []) {
      const short = c.maxMark - c.mark;
      if (short <= 0) continue;
      const theme = themeOf(c.criterion);
      const key = theme?.key ?? `criterion:${criterionKey(c.criterion)}`;
      const row = lost.get(key) ?? {
        key,
        label: theme?.label ?? c.criterion,
        advice:
          theme?.advice ?? c.nextStep ?? 'Look at what the marker asked for on this criterion.',
        questions: 0,
        marksLost: 0,
        prompts: new Set<string>(),
      };
      row.prompts.add(a.promptId);
      row.marksLost += short;
      lost.set(key, row);
    }
  }
  const weaknesses = [...lost.values()]
    .map(({ prompts, ...row }) => ({ ...row, questions: prompts.size }))
    .filter((w) => w.questions >= 2)
    .sort((a, b) => b.questions - a.questions || b.marksLost - a.marksLost)
    .slice(0, 5);

  const recommendations: Recommendation[] = [];
  const weakOutcome = byOutcome.find((r) => r.share < REVISE_BELOW);
  if (weakOutcome) {
    recommendations.push({
      kind: 'outcome',
      title: `Revise outcome ${weakOutcome.label}`,
      reason: `${pct(weakOutcome.share)} of the marks across ${plural(weakOutcome.questions, 'question')}${
        weakOutcome.detail ? `: ${weakOutcome.detail}` : '.'
      }`,
    });
  }
  const weakVerb = byVerb.find((r) => r.share < REVISE_BELOW);
  if (weakVerb) {
    recommendations.push({
      kind: 'verb',
      title: `Practise "${weakVerb.label}" questions`,
      reason: `${pct(weakVerb.share)} of the marks so far. Check what the verb asks you to do before you plan.`,
    });
  }
  if (weaknesses[0]) {
    recommendations.push({
      kind: 'weakness',
      title: weaknesses[0].label,
      reason: `Cost marks on ${plural(weaknesses[0].questions, 'question')}. ${weaknesses[0].advice}`,
    });
  }
  const weakValue = [...byValue].sort(weakestFirst).find((r) => r.share < REVISE_BELOW);
  if (weakValue && recommendations.length < 3) {
    recommendations.push({
      kind: 'value',
      title: `Work on ${weakValue.label.replace(/^10 marks or more$/, '10+ mark')} questions`,
      reason: `${pct(weakValue.share)} of the marks on questions of this length.`,
    });
  }

  const summaries = oldestFirst.map((a) => summarise(a, index.get(a.promptId)));
  const recent = [...summaries].reverse().slice(0, 5);
  const best = latest
    .map((a) => summarise(a, index.get(a.promptId)))
    .sort(
      (a, b) =>
        b.mark / Math.max(1, b.totalMarks) - a.mark / Math.max(1, a.totalMarks) ||
        b.totalMarks - a.totalMarks ||
        b.at.localeCompare(a.at)
    )
    .slice(0, 5);

  const improvements: Improvement[] = [...byPrompt.values()]
    .filter((list) => list.length > 1)
    .map((list) => {
      const first = list[0];
      const last = list[list.length - 1];
      return {
        promptId: first.promptId,
        question:
          index.get(first.promptId)?.prompt.question ?? 'A question no longer in the library',
        first: { mark: first.result.overallMark, attemptNumber: first.attemptNumber },
        latest: {
          mark: last.result.overallMark,
          attemptNumber: last.attemptNumber,
          assisted: last.assisted,
        },
        totalMarks: last.totalMarks,
      };
    })
    .filter((i) => i.latest.mark !== i.first.mark)
    .sort((a, b) => b.latest.mark - b.first.mark - (a.latest.mark - a.first.mark));

  // The running standing at the end of each day something was marked.
  const trend: TrendPoint[] = [];
  const standing = new Map<string, number>();
  for (const a of oldestFirst) {
    standing.set(a.promptId, shareOf(a));
    const day = dayOf(a.at);
    const point = { day, share: average([...standing.values()]) ?? 0, questions: standing.size };
    if (trend.length && trend[trend.length - 1].day === day) trend[trend.length - 1] = point;
    else trend.push(point);
  }

  return {
    attempts: attempts.length,
    questions: latest.length,
    share: average(latest.map(shareOf)) ?? 0,
    byOutcome,
    byVerb,
    byValue,
    split,
    weaknesses,
    recommendations: recommendations.slice(0, 3),
    recent,
    best,
    improvements,
    trend,
  };
};

export const pct = (share: number): string => `${Math.round(share * 100)}%`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
