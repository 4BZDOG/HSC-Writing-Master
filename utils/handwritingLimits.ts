/**
 * Shared limits for the handwritten-answer upload (the `handwritingUpload`
 * feature). Pure constants with no imports, so the browser bundle and the
 * serverless proxy (api/_lib/requestGuard.ts) read the same numbers without
 * either one importing the other across a chunk boundary.
 *
 * Changing any of these is a policy change: the server refuses what the client
 * is allowed to send, so both sides must move together. The API copy lives in
 * api/_lib/handwriting.ts and is pinned to this file by
 * tests/unit/handwritingParity.test.ts.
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
