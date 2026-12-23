import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A drop-down in a creator dialog takes `CREATOR_SELECT` (DesignSpec, the form-controls
 * section): its arrow sits inside the padding. The browser's own arrow, left on a plain
 * bordered `<select>`, sits against the right edge and reads as unfinished.
 *
 * ManifestImportModal is left out: it hides the browser arrow (`appearance-none`) and
 * draws its own chevron, so it already keeps the arrow off the border.
 */

const COMPONENTS = join(__dirname, '../../components');
const CREATOR_SELECT_DIALOGS = [
  'TopicSyllabusImportModal.tsx',
  'SyllabusImportModal.tsx',
  'TopicImportModal.tsx',
];

describe('creator dialog drop-downs', () => {
  for (const file of CREATOR_SELECT_DIALOGS) {
    it(`${file} gives every <select> the creator select style`, () => {
      const source = readFileSync(join(COMPONENTS, file), 'utf8');
      const selects = [...source.matchAll(/<select\b/g)].map((m) => m.index ?? 0);
      expect(selects.length).toBeGreaterThan(0);
      for (const at of selects) {
        // The select's own attributes run up to its first child (an <option>).
        const tag = source.slice(at, source.indexOf('<', at + 7));
        expect(tag).toMatch(/className=\{CREATOR_SELECT\}/);
      }
    });
  }
});
