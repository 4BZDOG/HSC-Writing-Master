import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The creator dialogs take indigo as their one primary and selected colour (see
 * `CREATOR_PRIMARY_BUTTON`). Their on/off switches and selected cards must follow it.
 * Tailwind blue is the Sky tier-5 family in the spec, so a blue switch reads as a
 * band, and beside an indigo button it looks like a second accent.
 */

const COMPONENTS = join(__dirname, '../../components');
const CREATOR_DIALOGS = ['PromptGeneratorModal.tsx', 'ManualPromptModal.tsx'];

describe('creator dialog switches and selected cards', () => {
  for (const file of CREATOR_DIALOGS) {
    it(`${file} draws no blue selection or switch`, () => {
      const source = readFileSync(join(COMPONENTS, file), 'utf8');
      expect(source).not.toMatch(/\bbg-blue-\d{3}/);
      expect(source).not.toMatch(/\btext-blue-\d{3}/);
      expect(source).not.toMatch(/\bborder-blue-\d{3}/);
    });
  }

  it('the Write a question switch is indigo when on, and amber stays amber for past papers', () => {
    const source = readFileSync(join(COMPONENTS, 'ManualPromptModal.tsx'), 'utf8');
    expect(source).toContain("accent = 'indigo'");
    expect(source).toContain('bg-indigo-500/10 border-indigo-500/30');
    expect(source).toContain("accent === 'amber' ? 'bg-amber-500' : 'bg-indigo-500'");
  });
});
