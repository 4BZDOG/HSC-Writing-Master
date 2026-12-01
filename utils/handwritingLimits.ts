/**
 * Shared limits for the handwritten-answer upload (the `handwritingUpload`
 * feature). Constants and pure functions with no imports, so the browser bundle
 * and the serverless proxy (api/_lib/requestGuard.ts) run the same arithmetic
 * without either one importing the other across a chunk boundary.
 *
 * Changing any of these is a policy change: the server refuses what the client
 * is allowed to send, so both sides must move together. The API copy lives in
 * api/_lib/handwriting.ts and is pinned to this file by
 * tests/unit/handwritingParity.test.ts, which also runs both page counters over
 * the same fixtures.
 */

/** The feature key the client tags a transcription call with (`__feature`). */
export const HANDWRITING_FEATURE = 'handwritingUpload' as const;

/** The only model a transcription may run on: vision-capable and the cheapest. */
export const HANDWRITING_MODEL = 'gemini-3-flash-preview';

/** Most files (page photos or PDFs) in one transcription. */
export const HANDWRITING_MAX_FILES = 5;

/**
 * Total inline data across every part of one request, in base64 characters.
 * Keeps the request body under Vercel's 4.5 MB limit with room for the text.
 */
export const HANDWRITING_MAX_INLINE_CHARS = 4_000_000;

/** Largest PDF accepted, in raw bytes. PDFs are sent as-is, without re-encoding. */
export const HANDWRITING_MAX_PDF_BYTES = 3 * 1024 * 1024;

/** Longest edge of a photo after client-side downscaling, in pixels. */
export const HANDWRITING_IMAGE_MAX_EDGE = 2000;

/** MIME types a handwriting upload may carry. */
export const HANDWRITING_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
] as const;

export type HandwritingMimeType = (typeof HANDWRITING_MIME_TYPES)[number];

/**
 * What one transcription costs against the daily AI allowance, in units. The
 * proxy charges this BEFORE the provider call (api/gemini.ts, via the
 * consume_ai_quota_units RPC), so it is a fixed price per request rather than a
 * measure of tokens spent afterwards. projectDocs/cost-model.md has the reasoning
 * and the number.
 */

/** The instruction, the reply and the review: charged whatever the page count. */
export const HANDWRITING_BASE_UNITS = 1;

/** One light Gemini Flash call per page (see scripts/costModel.mjs). */
export const HANDWRITING_UNITS_PER_PAGE = 1;

/** Most pages in one transcription, across all files. A PDF counts its pages. */
export const HANDWRITING_MAX_PAGES = 10;

/**
 * A PDF's bytes per page, used only when its page objects cannot be found in
 * the file (compressed object streams). Conservative: a scanned page is larger.
 */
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
 * number of pages it holds. `data` is base64. The server copy
 * (api/_lib/handwriting.ts) must match this exactly; the parity test checks it.
 */
export const countHandwritingPages = (parts: ReadonlyArray<HandwritingInlinePart>): number =>
  parts.reduce(
    (total, { inlineData }) =>
      total +
      (inlineData.mimeType === 'application/pdf'
        ? countPdfPagesInBinary(atob(inlineData.data))
        : 1),
    0
  );
