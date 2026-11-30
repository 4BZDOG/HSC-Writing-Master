/**
 * Server-side mirror of utils/handwritingLimits.ts.
 *
 * The API layer cannot import from `utils/` (every other api/ module is
 * self-contained, and the functions bundle as plain Node), so the values the
 * proxy enforces are copied here. tests/unit/handwritingParity.test.ts fails
 * the build when either copy moves without the other.
 */

export const HANDWRITING_FEATURE = 'handwritingUpload' as const;
export const HANDWRITING_MODEL = 'gemini-3-flash-preview';
export const HANDWRITING_MAX_FILES = 5;
export const HANDWRITING_MAX_INLINE_CHARS = 4_000_000;
export const HANDWRITING_MAX_PDF_BYTES = 3 * 1024 * 1024;
export const HANDWRITING_IMAGE_MAX_EDGE = 2000;
export const HANDWRITING_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
] as const;

/** Units and page limits (see utils/handwritingLimits.ts). */
export const HANDWRITING_BASE_UNITS = 1;
export const HANDWRITING_UNITS_PER_PAGE = 1;
export const HANDWRITING_MAX_PAGES = 10;
export const PDF_BYTES_PER_PAGE_ESTIMATE = 150_000;

/** Units for a transcription of `pages` pages. */
export const handwritingUnits = (pages: number): number =>
  HANDWRITING_BASE_UNITS + pages * HANDWRITING_UNITS_PER_PAGE;

/** A PDF page object (`/Type /Page`), not the page tree node (`/Type /Pages`). */
const PDF_PAGE_OBJECT = /\/Type\s*\/Page(?!s)\b/g;

/**
 * Pages in a PDF, given its bytes as a latin1 (binary) string. Counts the page
 * objects; when there are none (object streams compress them away) estimates
 * from the size, and never returns less than one.
 */
export const countPdfPagesInBinary = (binary: string): number => {
  const found = binary.match(PDF_PAGE_OBJECT);
  if (found && found.length > 0) return found.length;
  return Math.max(1, Math.ceil(binary.length / PDF_BYTES_PER_PAGE_ESTIMATE));
};

/** One inline file part of a transcription request, as the Gemini API takes it. */
export interface HandwritingInlinePart {
  inlineData: { mimeType: string; data: string };
}

/**
 * Pages in the files of a transcription: an image is one page, a PDF is the
 * number of pages it holds. `data` is base64. Identical to the client copy in
 * utils/handwritingLimits.ts (only the base64 decoder differs: Buffer here, atob
 * there); tests/unit/handwritingParity.test.ts runs both over shared fixtures.
 */
export const countHandwritingPages = (parts: ReadonlyArray<HandwritingInlinePart>): number =>
  parts.reduce(
    (total, { inlineData }) =>
      total +
      (inlineData.mimeType === 'application/pdf'
        ? countPdfPagesInBinary(Buffer.from(inlineData.data, 'base64').toString('latin1'))
        : 1),
    0
  );
