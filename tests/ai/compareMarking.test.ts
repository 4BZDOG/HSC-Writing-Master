import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { runAiProxy } from '../../api/_lib/providers';
import { LONG_PROVIDER_TIMEOUT_MS } from '../../api/_lib/providerTimeout';
import { evaluateAnswer } from '../../services/geminiService';
import type { Prompt, SampleAnswer } from '../../types';
import { VARIANTS, type MarkingRequest } from './markingVariants';

/**
 * Marks the same answers several ways with the real model and sets the results side by side.
 *
 *   GEMINI_API_KEY=… npm run compare:marking
 *
 * It costs money (about A$0.07 a marking), so it is never part of the test suite. With no key it
 * prints what it would mark and what that would cost. ANSWERS and VARIANTS narrow it.
 *
 * Half of the answers are NESA's own sample answers, which a marker wrote for full marks. The
 * rest are the library's samples, written to a mark below that.
 */
const KEY = process.env.GEMINI_API_KEY || '';
const ANSWERS = Math.max(2, Math.min(60, Number(process.env.ANSWERS) || 24));
const CHOSEN = (process.env.VARIANTS || Object.keys(VARIANTS).join(','))
  .split(',')
  .map((v) => v.trim())
  .filter((v) => v in VARIANTS);
const AT_ONCE = 4;

/** Gemini 3.1 Pro, US dollars a token, thinking billed as output (projectDocs/cost-model.md). */
const PRICE = { input: 2 / 1e6, output: 12 / 1e6 };
const AUD_PER_USD = 1 / 0.694;

interface Case {
  course: string;
  prompt: Prompt;
  sample: SampleAnswer;
  official: boolean;
}

interface Run {
  variant: string;
  mark: number;
  seconds: number;
  firstWords: number;
  thinking: number;
  aud: number;
}

/** The same "random" order every time, so two runs mark the same answers. */
const orderOf = (id: string): number => {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};

const promptsIn = (node: unknown): Prompt[] => {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(promptsIn);
  const o = node as Record<string, unknown>;
  const own = o.question && o.totalMarks ? [o as unknown as Prompt] : [];
  return [...own, ...Object.values(o).flatMap(promptsIn)];
};

/** Marks a question is worth: short, middling and extended. */
const SIZES = [
  [3, 4],
  [5, 8],
  [9, 40],
];

/** Answers spread over the courses and the size of the question, half of them NESA's. */
const chooseCases = (count: number): Case[] => {
  const files = readdirSync('public/courseData').filter((f) => /^HSC.*\.json$/.test(f));
  const all: Case[] = files.flatMap((file) =>
    promptsIn(JSON.parse(readFileSync(`public/courseData/${file}`, 'utf8'))).flatMap((prompt) =>
      (prompt.sampleAnswers ?? [])
        .filter((s) => prompt.markingCriteria?.trim() && s.answer.trim())
        .map((sample) => ({
          course: file.replace(/^HSC|\d*\.json$/g, ''),
          prompt,
          sample,
          official: sample.source === 'HSC_EXEMPLAR',
        }))
    )
  );
  const pick = (pool: Case[], n: number): Case[] => {
    const sorted = [...pool].sort((a, b) => orderOf(a.sample.id) - orderOf(b.sample.id));
    const picked: Case[] = [];
    const seen = new Map<string, number>();
    // Each round lets a course give one more, so the first ones are all from different courses.
    for (let round = 1; picked.length < n && round < 60; round += 1) {
      for (const [low, high] of SIZES) {
        const c = sorted.find(
          ({ course, prompt, sample }) =>
            prompt.totalMarks >= low &&
            prompt.totalMarks <= high &&
            (seen.get(course) ?? 0) < round &&
            !picked.some((p) => p.sample.id === sample.id)
        );
        if (!c || picked.length >= n) continue;
        seen.set(c.course, (seen.get(c.course) ?? 0) + 1);
        picked.push(c);
      }
    }
    return picked;
  };
  const half = Math.ceil(count / 2);
  return [
    ...pick(
      all.filter((c) => c.official),
      half
    ),
    ...pick(
      all.filter((c) => !c.official && c.sample.mark > 0 && c.sample.mark < c.prompt.totalMarks),
      count - half
    ),
  ];
};

const middle = (values: number[], q = 0.5): number =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * q)] ?? NaN;
const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
const percent = (share: number): string => `${Math.round(share * 100)}%`;

const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
};

/** Which marking a request belongs to, so several can run at once. */
const marking = new AsyncLocalStorage<{
  variant: string;
  done: (run: Omit<Run, 'variant' | 'mark'>) => void;
}>();
const realFetch = globalThis.fetch;

beforeAll(() => {
  // Everything the app does on either side of the call is the app's own. Only the hop to the
  // server is replaced, by the server's own code.
  globalThis.fetch = async (input, init) => {
    const current = marking.getStore();
    if (!current || !String(input).endsWith('/api/gemini')) return realFetch(input, init);
    const request = VARIANTS[current.variant].change(
      JSON.parse(String(init?.body)) as MarkingRequest
    );
    const start = Date.now();
    let firstWords = 0;
    const { status, body } = await runAiProxy(
      request,
      { gemini: KEY },
      {
        timeoutMs: LONG_PROVIDER_TIMEOUT_MS,
        onText: () => {
          firstWords ||= Date.now() - start;
        },
      }
    );
    const usage = (body as { usageMetadata?: Record<string, number> })?.usageMetadata ?? {};
    const thinking = usage.thoughtsTokenCount ?? 0;
    if (status === 200)
      current.done({
        seconds: (Date.now() - start) / 1000,
        firstWords: firstWords / 1000,
        thinking,
        aud:
          ((usage.promptTokenCount ?? 0) * PRICE.input +
            ((usage.candidatesTokenCount ?? 0) + thinking) * PRICE.output) *
          AUD_PER_USD,
      });
    return new Response(JSON.stringify(body), { status });
  };
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

const mark = async ({ prompt, sample }: Case, variant: string): Promise<Run | null> => {
  let measured: Omit<Run, 'variant' | 'mark'> | null = null;
  try {
    const result = await marking.run({ variant, done: (run) => (measured = run) }, () =>
      evaluateAnswer(
        sample.answer,
        // Not shown the answer it is marking, or what that was worth.
        { ...prompt, sampleAnswers: prompt.sampleAnswers?.filter((s) => s.id !== sample.id) },
        undefined,
        undefined,
        { withRewrite: false }
      )
    );
    return (
      measured && {
        ...(measured as Omit<Run, 'variant' | 'mark'>),
        variant,
        mark: result.overallMark,
      }
    );
  } catch (error) {
    say(`- failed: ${VARIANTS[variant].label}, ${prompt.id}: ${(error as Error).message}`);
    return null;
  }
};

it(
  'marks the same answers each way',
  async () => {
    const cases = chooseCases(ANSWERS);
    expect(cases).toHaveLength(ANSWERS);
    const jobs = cases.flatMap((c, i) => CHOSEN.map((variant) => ({ i, c, variant })));
    say(
      `## Marking comparison\n\n${cases.length} answers, ${CHOSEN.length} ways, ${jobs.length} markings, about A$${(jobs.length * 0.07).toFixed(2)}.\n`
    );
    if (!KEY) {
      for (const c of cases)
        say(
          `- ${c.course}, ${c.prompt.verb} ${c.prompt.totalMarks}: ${c.official ? 'NESA' : 'library'} answer worth ${c.sample.mark}`
        );
      say('\nNo GEMINI_API_KEY, so nothing was marked.');
      return;
    }

    const results: Record<string, Run>[] = cases.map(() => ({}));
    let next = 0;
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next < jobs.length) {
          const { i, c, variant } = jobs[next++];
          const run = await mark(c, variant);
          if (run) results[i][variant] = run;
        }
      })
    );

    say(
      '| Way | NESA answers: share of the marks given | Library answers: marks away from their label | Same mark as today | Within one mark of today | Seconds, middle and slowest tenth | First words | Thinking tokens | Cost |'
    );
    say('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const variant of CHOSEN) {
      const rows = cases.flatMap((c, i) => {
        const run = results[i][variant];
        return run ? [{ c, run, today: results[i].today as Run | undefined }] : [];
      });
      if (rows.length === 0) continue;
      const official = rows.filter((r) => r.c.official);
      const library = rows.filter((r) => !r.c.official);
      const paired = rows.filter((r) => r.today).map((r) => Math.abs(r.run.mark - r.today!.mark));
      const seconds = rows.map((r) => r.run.seconds);
      say(
        `| ${VARIANTS[variant].label} | ${percent(mean(official.map((r) => r.run.mark / r.c.prompt.totalMarks)))} | ${mean(library.map((r) => Math.abs(r.run.mark - r.c.sample.mark))).toFixed(2)} | ${percent(mean(paired.map((d) => Number(d === 0))))} | ${percent(mean(paired.map((d) => Number(d <= 1))))} | ${middle(seconds).toFixed(0)}, ${middle(seconds, 0.9).toFixed(0)} | ${middle(rows.map((r) => r.run.firstWords)).toFixed(0)} | ${middle(rows.map((r) => r.run.thinking)).toFixed(0)} | A$${mean(rows.map((r) => r.run.aud)).toFixed(3)} |`
      );
    }
    const spent = results.flatMap((r) => Object.values(r)).reduce((sum, r) => sum + r.aud, 0);
    say(`\nSpent about A$${spent.toFixed(2)}.\n\n### Every answer\n`);
    cases.forEach((c, i) =>
      say(
        `- ${c.course}, ${c.prompt.verb} ${c.prompt.totalMarks}, ${c.official ? 'NESA' : 'library'} answer worth ${c.sample.mark}: ` +
          CHOSEN.map((v) => `${VARIANTS[v].label} ${results[i][v]?.mark ?? 'failed'}`).join(', ')
      )
    );
    expect(results.some((r) => Object.keys(r).length > 0)).toBe(true);
  },
  60 * 60_000
);
