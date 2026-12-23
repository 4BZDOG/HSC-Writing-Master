import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The fields and primary actions of the syllabus import dialog and the two admin
 * tools that sit beside it take the creator dialogs' chrome.
 *
 * A text field beside a drop-down in the same dialog took a lighter fill and a
 * smaller radius than the drop-down, so the two read as different tools. The Force
 * sync and Save Keys buttons were the one primary action of their dialogs, and were
 * drawn in Tailwind blue and the accent tint. Blue is the tier 5 family in the spec,
 * so a blue primary read as a band; the creator primary is indigo-600 in both themes.
 */

const COMPONENTS = join(__dirname, '../../components');
const read = (...parts: string[]) => readFileSync(join(COMPONENTS, ...parts), 'utf8');

describe('syllabus import fields', () => {
  it('SyllabusImportModal draws no text field in the light surface fill', () => {
    const source = read('SyllabusImportModal.tsx');
    expect(source).not.toMatch(
      /bg-\[rgb\(var\(--color-bg-surface-light\)\)\] light:bg-white border border-slate-300/
    );
  });

  it('the new course name, outcomes and topic name take CREATOR_INPUT', () => {
    const source = read('SyllabusImportModal.tsx');
    const fields = source.match(/className=\{(CREATOR_INPUT|`\$\{CREATOR_INPUT\} )/g) ?? [];
    expect(fields.length).toBeGreaterThanOrEqual(3);
  });
});

describe('admin tool primary actions', () => {
  it('RuntimeKeyModal makes Save Keys the creator primary', () => {
    const source = read('admin', 'RuntimeKeyModal.tsx');
    const at = source.indexOf('Save Keys');
    const tag = source.slice(source.lastIndexOf('<button', at), at);
    expect(tag).toMatch(/className=\{CREATOR_PRIMARY_BUTTON\}/);
  });

  it('DatabaseDashboard makes Force sync the creator primary, not Tailwind blue', () => {
    const source = read('admin', 'DatabaseDashboard.tsx');
    const at = source.indexOf("'Force sync'");
    const tag = source.slice(source.lastIndexOf('<button', at), at);
    expect(tag).toMatch(/CREATOR_PRIMARY_BUTTON/);
    expect(tag).not.toMatch(/bg-blue-600/);
  });
});

describe('admin segmented controls', () => {
  // The selected segment is a neutral raised tile: white/12 in the dark theme,
  // white in the light. Filling it with the text colour inverted it, so the dark
  // theme drew a solid white segment on a dark dialog.
  it('SeatEconomics does not invert the selected window in the dark theme', () => {
    const source = read('admin', 'SeatEconomics.tsx');
    expect(source).not.toMatch(
      /bg-\[rgb\(var\(--color-text-primary\)\)\] text-\[rgb\(var\(--color-bg-surface\)\)\]/
    );
    expect(source).toMatch(/bg-white\/\[0\.12\]/);
  });
});
