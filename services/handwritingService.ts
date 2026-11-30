/**
 * Client side of the handwritten-answer upload (`handwritingUpload`, Plus).
 *
 * Three jobs, all before anything leaves the browser:
 *   1. Decide which dropped or picked files are pages we can read, and say why
 *      the rest are not (`validateHandwritingFiles`).
 *   2. Shrink photos to a size the proxy will take, and turn every file into an
 *      inline-data part (`prepareHandwritingParts`).
 *   3. Refuse a bundle whose total is over the request budget, in words a
 *      student can act on, before a call is spent on it.
 *
 * The numbers live in utils/handwritingLimits.ts, which the server reads too.
 */
import {
  HANDWRITING_IMAGE_MAX_EDGE,
  HANDWRITING_MAX_FILES,
  HANDWRITING_MAX_INLINE_CHARS,
  HANDWRITING_MAX_PDF_BYTES,
  HANDWRITING_MIME_TYPES,
  type HandwritingMimeType,
} from '../utils/handwritingLimits';

/** Shown when the bundle is over the request budget (see `prepareHandwritingParts`). */
export const HANDWRITING_TOO_LARGE_MESSAGE =
  'Those pages are too large to send. Try fewer pages or a smaller photo.';

/** JPEG quality for a downscaled page. Text stays crisp at this setting. */
export const HANDWRITING_JPEG_QUALITY = 0.85;

export interface HandwritingInlinePart {
  inlineData: { mimeType: string; data: string };
}

const EXTENSION_MIME: Record<string, HandwritingMimeType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  pdf: 'application/pdf',
};

// Read at call time, not at module init: scripts/findModuleInitReads.mjs keeps
// imported values out of top-level reads, so a chunk cycle cannot see them unset.
const isAllowedMime = (mime: string): boolean =>
  (HANDWRITING_MIME_TYPES as readonly string[]).includes(mime);

/** Files a student is likely to drop, named the way they will see them. */
const ACCEPTED_LIST = 'JPEG, PNG, WebP, HEIC or PDF';

/** The `accept` attribute for the file picker. */
export const handwritingAccept = (): string =>
  [...HANDWRITING_MIME_TYPES, '.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.pdf'].join(',');

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
};

/**
 * The MIME type a file will be sent as, or null when it is not a page we accept.
 * Trusts `file.type` when the browser gives one (normalising the non-standard
 * `image/jpg`), and falls back to the extension when it does not, which is how
 * a HEIC from some Windows and Android pickers arrives.
 */
export const handwritingMimeFor = (
  file: Pick<File, 'name' | 'type'>
): HandwritingMimeType | null => {
  const declared = file.type.toLowerCase() === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase();
  if (declared && isAllowedMime(declared)) return declared as HandwritingMimeType;
  if (declared && declared !== 'application/octet-stream') return null;
  return EXTENSION_MIME[extensionOf(file.name)] ?? null;
};

export interface HandwritingFileCheck {
  /** The files that may be sent, in the order they were given, at most the limit. */
  ok: File[];
  /** Plain-English reasons for every file left out. Empty when all are fine. */
  errors: string[];
}

/**
 * Splits a selection into files we will send and reasons for the rest. Nothing
 * is read here, so this is cheap enough to run on every drop and pick.
 */
export const validateHandwritingFiles = (files: File[]): HandwritingFileCheck => {
  const ok: File[] = [];
  const errors: string[] = [];

  for (const file of files) {
    const mime = handwritingMimeFor(file);
    if (!mime) {
      errors.push(`${file.name} is not a file type we can read. Use ${ACCEPTED_LIST}.`);
      continue;
    }
    if (file.size === 0) {
      errors.push(`${file.name} is empty.`);
      continue;
    }
    if (mime === 'application/pdf' && file.size > HANDWRITING_MAX_PDF_BYTES) {
      errors.push(
        `${file.name} is larger than 3 MB. Export the pages as a smaller PDF, or send photos instead.`
      );
      continue;
    }
    if (ok.length >= HANDWRITING_MAX_FILES) {
      errors.push(
        `${file.name} was not added. You can send up to ${HANDWRITING_MAX_FILES} pages at a time.`
      );
      continue;
    }
    ok.push(file);
  }

  return { ok, errors };
};

const readAsBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      // `data:<type>;base64,<payload>`: keep the payload only.
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read that file.'));
    reader.readAsDataURL(blob);
  });

/**
 * Downscales a photo so its longest edge is at most `maxEdge`, re-encoded as
 * JPEG. Returns null when the browser cannot decode the file (HEIC outside
 * Safari, for one), so the caller can send the original bytes instead.
 */
const downscalePhoto = async (file: File, maxEdge: number): Promise<string | null> => {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const { width, height } = bitmap;
    if (!width || !height) return null;
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', HANDWRITING_JPEG_QUALITY);
    return dataUrl.slice(dataUrl.indexOf(',') + 1);
  } finally {
    bitmap.close?.();
  }
};

/** Total base64 characters across all parts, the number the budget is checked against. */
export const inlineCharCount = (parts: HandwritingInlinePart[]): number =>
  parts.reduce((sum, part) => sum + part.inlineData.data.length, 0);

/**
 * Turns the chosen files into inline-data parts for `transcribeHandwriting`.
 *
 * Photos are downscaled to `HANDWRITING_IMAGE_MAX_EDGE` and sent as JPEG; a
 * photo the browser cannot decode goes as-is. PDFs go as-is. Throws the same
 * sentence the server would send if the bundle is over budget, so the student
 * hears it from the box they are looking at, not from a refused request.
 */
export const prepareHandwritingParts = async (files: File[]): Promise<HandwritingInlinePart[]> => {
  const parts: HandwritingInlinePart[] = [];

  for (const file of files) {
    const mime = handwritingMimeFor(file);
    if (!mime) throw new Error(`${file.name} is not a file type we can read.`);

    const isPhoto = mime !== 'application/pdf';
    const scaled = isPhoto ? await downscalePhoto(file, HANDWRITING_IMAGE_MAX_EDGE) : null;
    if (scaled !== null) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: scaled } });
    } else {
      parts.push({ inlineData: { mimeType: mime, data: await readAsBase64(file) } });
    }
  }

  if (inlineCharCount(parts) > HANDWRITING_MAX_INLINE_CHARS) {
    throw new Error(HANDWRITING_TOO_LARGE_MESSAGE);
  }
  return parts;
};

/**
 * The response the editor should hold after a transcription is applied: the
 * transcription alone (`replace`), or set after what the student already wrote,
 * with one blank line between (`append`). Never adds a separator to an empty
 * response.
 */
export const joinTranscription = (
  current: string,
  transcribed: string,
  mode: 'replace' | 'append'
): string => {
  const text = transcribed.trim();
  if (mode === 'replace') return text;
  const before = current.trimEnd();
  return before ? `${before}\n\n${text}` : text;
};
