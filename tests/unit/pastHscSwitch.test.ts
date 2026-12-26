import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { removeThirdPartyFigures, stripPastHsc } from '../../scripts/stripPastHsc.mjs';
import { hidePastHsc } from '../../utils/pastHscAccess';
import { isAdaptedPastQuestion } from '../../utils/pastHscCredit';
import type { Course } from '../../types';

const dir = mkdtempSync(join(tmpdir(), 'past-hsc-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const prompts = (node: unknown): { isPastHSC?: boolean }[] => {
  if (!node || typeof node !== 'object') return [];
  const own = 'totalMarks' in node && 'question' in node ? [node as { isPastHSC?: boolean }] : [];
  return [...own, ...Object.values(node).flatMap(prompts)];
};

describe('past HSC switch', () => {
  it('leaves no past question or past figure in the published files', () => {
    cpSync(join(process.cwd(), 'public/courseData'), dir, { recursive: true });
    stripPastHsc(dir);
    const all = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.json') && !f.endsWith('manifest.json'))
      .flatMap((f) => prompts(JSON.parse(readFileSync(join(dir, f), 'utf8'))));
    expect(all.length).toBeGreaterThan(1000);
    expect(all.filter((p) => p.isPastHSC)).toEqual([]);
    // The originals are untouched.
    expect(existsSync(join(process.cwd(), 'public/courseData/images'))).toBe(true);
  }, 60_000);

  it('hides past questions a browser already holds, and nothing else', () => {
    const courses = JSON.parse(
      readFileSync(join(process.cwd(), 'public/courseData/HSCBiology.json'), 'utf8')
    ) as Course[];
    const hidden = prompts(hidePastHsc(courses, true));
    expect(hidden.length).toBeGreaterThan(0);
    expect(hidden.some((p) => p.isPastHSC)).toBe(false);
    expect(hidePastHsc(courses, false)).toBe(courses);
  });
});

describe('past HSC credit', () => {
  it('marks only reworded English questions as adapted', () => {
    expect(isAdaptedPastQuestion({ id: 'prompt-en-158' })).toBe(true);
    expect(isAdaptedPastQuestion({ id: 'prompt-bio-hsc-2023-21a' })).toBe(false);
    expect(isAdaptedPastQuestion({ id: 'prompt-bio-hsc-2023-21a' }, true)).toBe(true);
  });
});

describe("other people's figures", () => {
  it('are left out of published files even when past questions are shown', () => {
    const copy = mkdtempSync(join(tmpdir(), 'third-party-'));
    cpSync(join(process.cwd(), 'public/courseData/images'), join(copy, 'images'), {
      recursive: true,
    });
    const names = JSON.parse(
      readFileSync(join(process.cwd(), 'data/thirdPartyFigures.json'), 'utf8')
    ) as string[];
    const before = readdirSync(join(copy, 'images'));
    expect(names.filter((name) => !before.includes(name))).toEqual([]);
    removeThirdPartyFigures(copy, names);
    expect(readdirSync(join(copy, 'images'))).toHaveLength(before.length - names.length);
    rmSync(copy, { recursive: true, force: true });
  });
});
