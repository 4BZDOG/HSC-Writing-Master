import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  handwritingMimeFor,
  validateHandwritingFiles,
  prepareHandwritingParts,
  joinTranscription,
  inlineCharCount,
  HANDWRITING_TOO_LARGE_MESSAGE,
} from '../../services/handwritingService';
import {
  HANDWRITING_MAX_FILES,
  HANDWRITING_MAX_PDF_BYTES,
  HANDWRITING_IMAGE_MAX_EDGE,
} from '../../utils/handwritingLimits';

/**
 * The client half of the handwriting budget. The server refuses the same
 * limits (api/_lib/requestGuard.ts), so this is what stops a student from
 * spending a call on a bundle that cannot go through.
 */

const file = (name: string, type: string, size = 1024) =>
  new File([new Uint8Array(size)], name, { type });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('handwritingMimeFor', () => {
  it('accepts the declared photo and PDF types', () => {
    expect(handwritingMimeFor(file('page.jpg', 'image/jpeg'))).toBe('image/jpeg');
    expect(handwritingMimeFor(file('page.png', 'image/png'))).toBe('image/png');
    expect(handwritingMimeFor(file('page.pdf', 'application/pdf'))).toBe('application/pdf');
  });

  it('reads the non-standard image/jpg as JPEG', () => {
    expect(handwritingMimeFor(file('page.jpg', 'image/jpg'))).toBe('image/jpeg');
  });

  it('falls back to the extension when the browser gives no type (HEIC from some pickers)', () => {
    expect(handwritingMimeFor(file('IMG_0001.HEIC', ''))).toBe('image/heic');
    expect(handwritingMimeFor(file('scan.pdf', ''))).toBe('application/pdf');
  });

  it('refuses a type we do not accept, even with a friendly extension', () => {
    expect(handwritingMimeFor(file('notes.docx', 'application/msword'))).toBeNull();
    expect(handwritingMimeFor(file('page.jpg', 'image/gif'))).toBeNull();
  });
});

describe('validateHandwritingFiles', () => {
  it('keeps readable pages in the order given and reports nothing', () => {
    const a = file('a.jpg', 'image/jpeg');
    const b = file('b.pdf', 'application/pdf');
    const result = validateHandwritingFiles([a, b]);
    expect(result.ok).toEqual([a, b]);
    expect(result.errors).toEqual([]);
  });

  it('refuses an unsupported file, with its name and the list of types', () => {
    const result = validateHandwritingFiles([file('essay.docx', 'application/msword')]);
    expect(result.ok).toEqual([]);
    expect(result.errors[0]).toMatch(/essay\.docx/);
    expect(result.errors[0]).toMatch(/JPEG, PNG, WebP, HEIC or PDF/);
  });

  it('refuses an empty file', () => {
    const result = validateHandwritingFiles([file('blank.png', 'image/png', 0)]);
    expect(result.ok).toEqual([]);
    expect(result.errors[0]).toMatch(/empty/);
  });

  it('refuses a PDF over the size cap but keeps the photos beside it', () => {
    const photo = file('p.jpg', 'image/jpeg');
    const big = file('big.pdf', 'application/pdf', HANDWRITING_MAX_PDF_BYTES + 1);
    const result = validateHandwritingFiles([photo, big]);
    expect(result.ok).toEqual([photo]);
    expect(result.errors[0]).toMatch(/big\.pdf is larger than 3 MB/);
  });

  it('takes at most the page limit and says which were left out', () => {
    const pages = Array.from({ length: HANDWRITING_MAX_FILES + 2 }, (_, i) =>
      file(`p${i}.png`, 'image/png')
    );
    const result = validateHandwritingFiles(pages);
    expect(result.ok).toHaveLength(HANDWRITING_MAX_FILES);
    expect(result.ok).toEqual(pages.slice(0, HANDWRITING_MAX_FILES));
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toMatch(/p5\.png was not added/);
  });
});

describe('prepareHandwritingParts', () => {
  it('downscales a photo to the longest-edge cap and sends it as JPEG, without the data: prefix', async () => {
    let widthSeen = 0;
    let heightSeen = 0;
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 4000, height: 3000, close: vi.fn() }))
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
      this: HTMLCanvasElement
    ) {
      widthSeen = this.width;
      heightSeen = this.height;
      return 'data:image/jpeg;base64,QUJDRA==';
    });

    const parts = await prepareHandwritingParts([file('page.jpg', 'image/jpeg', 5000)]);

    expect(parts).toEqual([{ inlineData: { mimeType: 'image/jpeg', data: 'QUJDRA==' } }]);
    expect(widthSeen).toBe(HANDWRITING_IMAGE_MAX_EDGE);
    expect(heightSeen).toBe(1500);
  });

  it('sends a photo the browser cannot decode (HEIC) as its original bytes', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('decode failed');
      })
    );
    const parts = await prepareHandwritingParts([file('IMG.heic', 'image/heic', 3)]);
    expect(parts[0].inlineData.mimeType).toBe('image/heic');
    // Three zero bytes, base64 encoded.
    expect(parts[0].inlineData.data).toBe('AAAA');
  });

  it('sends a PDF as its original bytes, without decoding it', async () => {
    const bitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', bitmap);
    const parts = await prepareHandwritingParts([file('scan.pdf', 'application/pdf', 3)]);
    expect(parts[0].inlineData.mimeType).toBe('application/pdf');
    expect(bitmap).not.toHaveBeenCalled();
  });

  it("refuses a bundle whose inline data is over the request budget, in the server's words", async () => {
    // Two 2 MB PDFs: about 5.6 million base64 characters, over the 4 million cap.
    const twoMb = 2 * 1024 * 1024;
    const pages = [
      file('one.pdf', 'application/pdf', twoMb),
      file('two.pdf', 'application/pdf', twoMb),
    ];
    await expect(prepareHandwritingParts(pages)).rejects.toThrow(HANDWRITING_TOO_LARGE_MESSAGE);
  });
});

describe('inlineCharCount', () => {
  it('sums the data across every part', () => {
    expect(
      inlineCharCount([
        { inlineData: { mimeType: 'image/jpeg', data: 'abc' } },
        { inlineData: { mimeType: 'application/pdf', data: 'defgh' } },
      ])
    ).toBe(8);
  });
});

describe('joinTranscription', () => {
  it('replaces the response with the transcription, trimmed', () => {
    expect(joinTranscription('Old draft', '  New words \n', 'replace')).toBe('New words');
  });

  it('adds the transcription to the end after one blank line', () => {
    expect(joinTranscription('First part.\n\n', 'Second part.', 'append')).toBe(
      'First part.\n\nSecond part.'
    );
  });

  it('does not add a separator to an empty response', () => {
    expect(joinTranscription('   ', 'Only part.', 'append')).toBe('Only part.');
  });
});
