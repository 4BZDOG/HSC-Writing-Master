import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ClassAttempt, QuestionPlace } from '../../utils/classRecords';
import { questionText } from '../../utils/classRecords';

/**
 * The Teacher hub is a teacher's own tool, so its chrome is held to the same rules as
 * the rest of the app: a stat tile is a wide box (not a square tile), a drop-down takes
 * the shared select style, and a question reads as words, not as markup.
 */

const HUB_DIR = join(__dirname, '../../components/teacher');
const hubFiles = readdirSync(HUB_DIR)
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => ({ name: f, source: readFileSync(join(HUB_DIR, f), 'utf8') }));

describe('Teacher hub chrome', () => {
  it('draws its stat tiles with a radius that holds on a wide box', () => {
    const hubUi = readFileSync(join(HUB_DIR, 'hubUi.tsx'), 'utf8');
    const tile = hubUi.slice(hubUi.indexOf('export const StatTile'));
    expect(tile.slice(0, tile.indexOf('</div>'))).not.toMatch(/rounded-tile/);
    expect(tile).toMatch(/rounded-xl/);
  });

  it('gives every native drop-down the shared select style', () => {
    const offenders = hubFiles.flatMap(({ name, source }) =>
      [...source.matchAll(/<select\b/g)]
        .filter((m) => !source.slice(m.index!, m.index! + 400).includes('HUB_SELECT'))
        .map(() => name)
    );
    expect(offenders, 'use HUB_SELECT on every <select>').toEqual([]);
  });

  it('keeps control edges on the border token, not the light-theme slate that misses 3:1', () => {
    const hubUi = readFileSync(join(HUB_DIR, 'hubUi.tsx'), 'utf8');
    const controls = hubUi.slice(hubUi.indexOf('export const HUB_BUTTON'));
    expect(controls.slice(0, controls.indexOf('HUB_PRIMARY'))).not.toMatch(/border-slate-300/);
    expect(hubUi).toMatch(/HUB_BUTTON[\s\S]*?border-edge/);
    expect(hubUi).toMatch(/HUB_INPUT[\s\S]*?border-edge/);
  });
});

describe('questionText in class records', () => {
  const attempt = { promptId: 'p1', snapshot: null } as unknown as ClassAttempt;

  it('reads a question with code ticks as plain words', () => {
    const places = new Map([
      [
        'p1',
        {
          prompt: {
            question: 'Outline how the `Players` table relates to the `Teams` table.',
          },
        } as unknown as QuestionPlace,
      ],
    ]);
    expect(questionText(attempt, places)).toBe(
      'Outline how the Players table relates to the Teams table.'
    );
  });

  it('keeps underscores and asterisks in a question exactly as written', () => {
    const places = new Map([
      ['p1', { prompt: { question: 'Let x_1 * y_1 be the inputs.' } } as unknown as QuestionPlace],
    ]);
    expect(questionText(attempt, places)).toBe('Let x_1 * y_1 be the inputs.');
  });
});
