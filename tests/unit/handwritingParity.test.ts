import { describe, it, expect } from 'vitest';
import * as shared from '../../utils/handwritingLimits';
import * as server from '../../api/_lib/handwriting';

/**
 * The API copy of the handwriting limits is a mirror, not an import: api/
 * does not import from utils/. This test is what keeps the two from drifting.
 */
describe('handwriting limits, client and server', () => {
  it('the server copy exports every value the server enforces, equal to the shared module', () => {
    const names = [
      'HANDWRITING_FEATURE',
      'HANDWRITING_MODEL',
      'HANDWRITING_MAX_FILES',
      'HANDWRITING_MAX_INLINE_CHARS',
      'HANDWRITING_MAX_PDF_BYTES',
      'HANDWRITING_IMAGE_MAX_EDGE',
      'HANDWRITING_MIME_TYPES',
      'HANDWRITING_BASE_UNITS',
      'HANDWRITING_UNITS_PER_PAGE',
      'HANDWRITING_MAX_PAGES',
      'PDF_BYTES_PER_PAGE_ESTIMATE',
    ] as const;
    for (const name of names) {
      expect(server[name], name).toEqual(shared[name]);
    }
  });

  it('the server copy counts pages and prices units exactly as the shared module does', () => {
    const functions = ['handwritingUnits', 'countPdfPagesInBinary'] as const;
    for (const name of functions) {
      expect(server[name], name).toBeTypeOf('function');
    }
    expect(server.handwritingUnits(4)).toBe(shared.handwritingUnits(4));
    expect(server.countPdfPagesInBinary('/Type /Page /Type /Pages')).toBe(
      shared.countPdfPagesInBinary('/Type /Page /Type /Pages')
    );
  });
});
