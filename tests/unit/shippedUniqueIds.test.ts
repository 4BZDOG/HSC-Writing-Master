import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';

/**
 * Prompt and sample answer ids must be unique across every shipped course.
 *
 * The database seed matches rows on these ids alone, so two courses sharing one
 * means loading the second overwrites the first. That happened when Economics
 * and Enterprise Computing both used `prompt-ec-practice-NN`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
const ROOT = join(process.cwd(), 'public/courseData');
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));

function shippedPrompts(): { file: string; prompt: any }[] {
  const found: { file: string; prompt: any }[] = [];
  for (const entry of manifest.entries.filter((e: any) => e.type === 'course')) {
    const raw = JSON.parse(readFileSync(join(ROOT, entry.file), 'utf8'));
    for (const course of Array.isArray(raw) ? raw : [raw])
      for (const topic of course.topics ?? [])
        for (const sub of topic.subTopics ?? [])
          for (const dp of sub.dotPoints ?? [])
            for (const prompt of dp.prompts ?? []) found.push({ file: entry.file, prompt });
  }
  return found;
}

function sharedAcrossFiles(rows: [string, string][]): string[] {
  const files = new Map<string, Set<string>>();
  for (const [id, file] of rows) files.set(id, (files.get(id) ?? new Set()).add(file));
  return [...files].filter(([, f]) => f.size > 1).map(([id, f]) => `${id}: ${[...f].join(', ')}`);
}

describe('shipped ids', () => {
  const prompts = shippedPrompts();

  it('never shares a prompt id between courses', () => {
    expect(sharedAcrossFiles(prompts.map(({ file, prompt }) => [prompt.id, file]))).toEqual([]);
  });

  it('never shares a sample answer id between courses', () => {
    const answers = prompts.flatMap(({ file, prompt }) =>
      (prompt.sampleAnswers ?? []).map((a: any): [string, string] => [a.id, file])
    );
    expect(sharedAcrossFiles(answers)).toEqual([]);
  });
});
