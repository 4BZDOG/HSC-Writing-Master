import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Figures that ship with the course data (`scenarioImage.src` under
 * public/courseData/images). Each one is drawn by scripts/figures/build.py and
 * attached by scripts/attachFigures.mjs; these checks keep the two in step.
 */
const root = process.cwd();
const dataDir = join(root, 'public', 'courseData');
const imageDir = join(dataDir, 'images');
const manifestDir = join(root, 'scripts', 'figures', 'manifest');

type AnyPrompt = {
  id: string;
  isPastHSC?: boolean;
  scenarioImage?: { id: string; alt?: string; src?: string };
};

function allPrompts(): AnyPrompt[] {
  const out: AnyPrompt[] = [];
  for (const file of readdirSync(dataDir).filter((f) => /^HSC.*\.json$/.test(f))) {
    const courses = JSON.parse(readFileSync(join(dataDir, file), 'utf8'));
    for (const course of courses) {
      for (const topic of course.topics ?? []) {
        for (const sub of topic.subTopics ?? []) {
          for (const dp of sub.dotPoints ?? []) out.push(...(dp.prompts ?? []));
        }
      }
    }
  }
  return out;
}

function manifestEntries(): [string, { file: string; alt: string }][] {
  const out: [string, { file: string; alt: string }][] = [];
  for (const f of readdirSync(manifestDir).filter((n) => n.endsWith('.json'))) {
    const entries = JSON.parse(readFileSync(join(manifestDir, f), 'utf8')) as Record<string, { file: string; alt: string }>;
    out.push(...Object.entries(entries));
  }
  return out;
}

function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file);
  // PNG signature, then IHDR: width and height are big-endian at bytes 16 and 20.
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('figures shipped with the course data', () => {
  const prompts = allPrompts();
  const withSrc = prompts.filter((p) => p.scenarioImage?.src);

  it('every shipped image file exists', () => {
    for (const p of withSrc) {
      const rel = p.scenarioImage!.src!;
      expect(existsSync(join(root, 'public', rel)), `${p.id}: missing ${rel}`).toBe(true);
    }
  });

  it('every app-written figure is a PNG within the size limits', () => {
    // Past-paper stimulus images (some JPEG, some older) predate these limits and are not checked here.
    for (const [id, entry] of manifestEntries()) {
      const file = join(imageDir, entry.file);
      expect(existsSync(file), `${id}: missing ${entry.file}`).toBe(true);
      expect(statSync(file).size, `${id}: over 200 KB`).toBeLessThanOrEqual(200 * 1024);
      expect(pngSize(file).width, `${id}: wider than 1300 px`).toBeLessThanOrEqual(1300);
    }
  });

  it('every app-written figure has alt text and is attached to an app-written prompt', () => {
    const byId = new Map(prompts.map((p) => [p.id, p]));
    for (const [id] of manifestEntries()) {
      const p = byId.get(id);
      expect(p?.isPastHSC, `${id} is a past HSC question`).toBeFalsy();
      expect(p?.scenarioImage?.alt?.trim(), `${id}: no alt text`).toBeTruthy();
    }
  });

  it('every manifest entry is attached to its prompt with the same file', () => {
    const byId = new Map(prompts.map((p) => [p.id, p]));
    for (const [id, entry] of manifestEntries()) {
      const p = byId.get(id);
      expect(p, `${id} is not in the course data`).toBeTruthy();
      expect(p!.scenarioImage?.src, `${id} is not attached`).toBe(`courseData/images/${entry.file}`);
    }
  });
});
