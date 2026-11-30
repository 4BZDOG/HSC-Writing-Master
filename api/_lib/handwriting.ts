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
