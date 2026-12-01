import { describe, it, expect } from 'vitest';
import * as shared from '../../utils/handwritingLimits';
import * as server from '../../api/_lib/handwriting';

/**
 * How many pages a handwritten-answer upload is, and what it costs in units. The
 * client copy (utils/handwritingLimits.ts) and the server copy
 * (api/_lib/handwriting.ts) must agree on every fixture here, because the client
 * shows the price the server then charges.
 */

const base64 = (text: string): string => Buffer.from(text, 'latin1').toString('base64');

/** A PDF whose body holds `pages` page objects and one page-tree node (`/Type /Pages`). */
const pdfWithPages = (pages: number): string => {
  const objects = Array.from(
    { length: pages },
    (_, i) => `${i + 3} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n`
  ).join('');
  return base64(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n` +
      `2 0 obj\n<< /Type /Pages /Count ${pages} >>\nendobj\n` +
      objects +
      `%%EOF\n`
  );
};

const image = (data = 'aGVsbG8=', mimeType = 'image/jpeg') => ({ inlineData: { mimeType, data } });
const pdf = (data: string) => ({ inlineData: { mimeType: 'application/pdf', data } });

/** Several implementations to hold to the same answers. */
const copies = [
  ['client', shared],
  ['server', server],
] as const;

describe.each(copies)('%s copy: page counting and units', (_name, copy) => {
  it('counts an image as one page, whatever its size', () => {
    expect(copy.countHandwritingPages([image(), image('QQ==', 'image/png')])).toBe(2);
  });

  it('counts a PDF by its page objects, and not the page-tree node', () => {
    // Three /Type /Page objects and one /Type /Pages node: three pages.
    expect(copy.countHandwritingPages([pdf(pdfWithPages(3))])).toBe(3);
  });

  it('counts a one-page PDF as one page', () => {
    expect(copy.countHandwritingPages([pdf(pdfWithPages(1))])).toBe(1);
  });

  it('estimates a compressed PDF from its size, at least one page', () => {
    // No page objects in view (object streams compress them away): 400,000 bytes at
    // 150,000 bytes a page is three pages.
    const compressed = base64(`%PDF-1.5\n${'x'.repeat(400_000)}\n%%EOF`);
    expect(copy.countHandwritingPages([pdf(compressed)])).toBe(3);

    // A tiny PDF with no page objects still counts as one page, not zero.
    expect(copy.countHandwritingPages([pdf(base64('%PDF-1.5 tiny'))])).toBe(1);
  });

  it('adds the pages of every file in one upload', () => {
    expect(copy.countHandwritingPages([image(), pdf(pdfWithPages(3)), image()])).toBe(5);
  });

  it('counts no pages for no files', () => {
    expect(copy.countHandwritingPages([])).toBe(0);
  });

  it('prices an upload at the base units plus one unit a page', () => {
    expect(copy.HANDWRITING_BASE_UNITS).toBe(1);
    expect(copy.HANDWRITING_UNITS_PER_PAGE).toBe(1);
    expect(copy.handwritingUnits(0)).toBe(1);
    expect(copy.handwritingUnits(1)).toBe(2);
    expect(copy.handwritingUnits(3)).toBe(4);
    expect(copy.handwritingUnits(copy.HANDWRITING_MAX_PAGES)).toBe(11);
  });

  it('caps an upload at ten pages', () => {
    expect(copy.HANDWRITING_MAX_PAGES).toBe(10);
  });
});

describe('client and server copies agree on the same fixtures', () => {
  const fixtures: Array<{ name: string; parts: Array<ReturnType<typeof image>> }> = [
    { name: 'images only', parts: [image(), image('QQ==', 'image/webp')] },
    { name: 'one three-page PDF', parts: [pdf(pdfWithPages(3))] },
    { name: 'a compressed PDF', parts: [pdf(base64(`%PDF-1.5\n${'x'.repeat(250_000)}`))] },
    {
      name: 'mixed photos and PDFs',
      parts: [image(), pdf(pdfWithPages(4)), image('QQ==', 'image/png'), pdf(pdfWithPages(2))],
    },
  ];

  for (const { name, parts } of fixtures) {
    it(`${name}: the same page count and units`, () => {
      expect(server.countHandwritingPages(parts)).toBe(shared.countHandwritingPages(parts));
      expect(server.handwritingUnits(server.countHandwritingPages(parts))).toBe(
        shared.handwritingUnits(shared.countHandwritingPages(parts))
      );
    });
  }

  it('the PDF counter agrees on a raw binary string', () => {
    const binary = `%PDF-1.4 /Type /Page /Type /Pages /Type/Page>> ${'x'.repeat(10)}`;
    expect(server.countPdfPagesInBinary(binary)).toBe(shared.countPdfPagesInBinary(binary));
    expect(shared.countPdfPagesInBinary(binary)).toBe(2);
  });
});
