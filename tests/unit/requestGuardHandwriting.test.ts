import { describe, it, expect, vi } from 'vitest';
import { guardAiRequest, promptChars, type GuardVerdict } from '../../api/_lib/requestGuard';
import {
  HANDWRITING_MAX_FILES,
  HANDWRITING_MAX_INLINE_CHARS,
  HANDWRITING_MODEL,
} from '../../utils/handwritingLimits';

/**
 * The handwritten-answer transcription sends page photos inline. Only that
 * feature may carry file bytes, and only within its own limits. See
 * api/_lib/requestGuard.ts (inlineDataRefusal).
 */

const page = (data = 'aGVsbG8=', mimeType = 'image/jpeg') => ({ inlineData: { mimeType, data } });

const handwritingCall = (parts: unknown[], overrides: Record<string, unknown> = {}) => ({
  provider: 'gemini',
  model: HANDWRITING_MODEL,
  __feature: 'handwritingUpload',
  contents: { parts: [{ text: 'Transcribe this.' }, ...parts] },
  config: { responseMimeType: 'application/json', maxOutputTokens: 8192 },
  ...overrides,
});

const notStaff = vi.fn(async () => false);
const staff = vi.fn(async () => true);

const refused = (verdict: GuardVerdict, status: number) => {
  expect(verdict).toMatchObject({ ok: false, status });
  return 'error' in verdict ? verdict.error : '';
};

describe('a handwritten-answer transcription', () => {
  it('accepts a page photo from a student, on the pinned Gemini model', async () => {
    const verdict = await guardAiRequest(handwritingCall([page()]), notStaff);
    expect(verdict.ok).toBe(true);
  });

  it('accepts every allowed file type', async () => {
    const types = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
      'image/heif',
      'application/pdf',
    ];
    for (const mimeType of types) {
      const verdict = await guardAiRequest(handwritingCall([page('QQ==', mimeType)]), notStaff);
      expect(verdict.ok, mimeType).toBe(true);
    }
  });

  it('accepts up to the file limit, and refuses one more', async () => {
    const full = Array.from({ length: HANDWRITING_MAX_FILES }, () => page());
    expect((await guardAiRequest(handwritingCall(full), notStaff)).ok).toBe(true);
    const over = [...full, page()];
    refused(await guardAiRequest(handwritingCall(over), notStaff), 400);
  });

  it('refuses a file type outside the allow-list', async () => {
    const verdict = await guardAiRequest(handwritingCall([page('QQ==', 'image/gif')]), notStaff);
    refused(verdict, 400);
  });

  it('refuses a part with no mime type or no string data', async () => {
    refused(
      await guardAiRequest(handwritingCall([{ inlineData: { data: 'QQ==' } }]), notStaff),
      400
    );
    refused(
      await guardAiRequest(
        handwritingCall([{ inlineData: { mimeType: 'image/png', data: 7 } }]),
        notStaff
      ),
      400
    );
  });

  it('refuses a total over the inline budget with a 413, counting every part together', async () => {
    const half = 'A'.repeat(HANDWRITING_MAX_INLINE_CHARS / 2);
    const fits = await guardAiRequest(handwritingCall([page(half), page(half)]), notStaff);
    expect(fits.ok).toBe(true);
    const verdict = await guardAiRequest(handwritingCall([page(half), page(half + 'A')]), notStaff);
    const message = refused(verdict, 413);
    expect(message).toMatch(/too large/);
  });

  it('measures the text envelope without the inline data, so a large photo is not refused as a prompt', async () => {
    // Well over the 80k student text limit once base64 is counted, but the text
    // itself is short. The budget for the photo is the inline cap, not this.
    const big = 'B'.repeat(150_000);
    const verdict = await guardAiRequest(handwritingCall([page(big)]), notStaff);
    expect(verdict.ok).toBe(true);
  });

  it('still refuses a long text prompt sent with the handwriting tag', async () => {
    const verdict = await guardAiRequest(
      handwritingCall([page()], { contents: { parts: [{ text: 'x'.repeat(90_000) }, page()] } }),
      notStaff
    );
    refused(verdict, 413);
  });

  it('refuses any provider other than Gemini', async () => {
    refused(
      await guardAiRequest(
        handwritingCall([page()], { provider: 'anthropic', model: 'claude-sonnet-4-6' }),
        notStaff
      ),
      400
    );
  });

  it('accepts another of the app’s Gemini models (the overload fallback can move a call)', async () => {
    const verdict = await guardAiRequest(
      handwritingCall([page()], { model: 'gemini-3.1-pro-preview' }),
      notStaff
    );
    expect(verdict.ok).toBe(true);
  });

  it('lets staff through the handwriting limits, as it does every other student limit', async () => {
    const verdict = await guardAiRequest(
      handwritingCall([page('A'.repeat(HANDWRITING_MAX_INLINE_CHARS + 10))], {
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
      }),
      staff
    );
    expect(verdict.ok).toBe(true);
  });

  it('keeps the output ceiling and forwards the inline parts unchanged', async () => {
    const verdict = await guardAiRequest(
      handwritingCall([page()], { config: { maxOutputTokens: 65_536 } }),
      notStaff
    );
    expect(verdict.ok).toBe(true);
    if (verdict.ok) {
      expect(verdict.body.config).toMatchObject({ maxOutputTokens: 16_384 });
      expect(JSON.stringify(verdict.body.contents)).toContain('"data":"aGVsbG8="');
    }
  });
});

describe('inline data on any other feature', () => {
  const otherCall = (parts: unknown[], feature: unknown = 'evaluation') => ({
    provider: 'gemini',
    model: 'gemini-3-flash-preview',
    __feature: feature,
    contents: { parts: [{ text: 'Mark this.' }, ...parts] },
  });

  it('is refused for a student, whatever the feature tag', async () => {
    refused(await guardAiRequest(otherCall([page()]), notStaff), 400);
    refused(await guardAiRequest(otherCall([page()], undefined), notStaff), 400);
  });

  it('is refused for a student in the array form of contents', async () => {
    const body = {
      provider: 'gemini',
      model: 'gemini-3-flash-preview',
      contents: [{ role: 'user', parts: [{ text: 'Hi' }, page()] }],
    };
    refused(await guardAiRequest(body, notStaff), 400);
  });

  it('is allowed for staff', async () => {
    const verdict = await guardAiRequest(otherCall([page()]), staff);
    expect(verdict.ok).toBe(true);
  });

  it('is refused for a student even when the tag claims handwriting but the model is not pinned', async () => {
    // A student cannot smuggle files through another feature by choosing a
    // different tag: any inline data outside the handwriting path is refused.
    refused(await guardAiRequest(otherCall([page()], 'aiContentStudio'), notStaff), 400);
  });

  it('is not refused for a text-only call', async () => {
    const verdict = await guardAiRequest(otherCall([]), notStaff);
    expect(verdict.ok).toBe(true);
  });
});

describe('promptChars', () => {
  it('counts text and leaves the inline data out', () => {
    const withData = handwritingCall([page('C'.repeat(10_000))]);
    const withoutData = handwritingCall([page('')]);
    expect(promptChars(withData)).toBe(promptChars(withoutData));
  });
});

describe('the page cap on a transcription', () => {
  // A PDF is counted by its page objects, so a fixture of n of them is n pages.
  const pdfOfPages = (pages: number): string =>
    Buffer.from(
      `%PDF-1.4\n` +
        Array.from({ length: pages }, (_, i) => `${i + 3} 0 obj << /Type /Page >> endobj\n`).join(
          ''
        ),
      'latin1'
    ).toString('base64');
  const pdf = (pages: number) => ({
    inlineData: { mimeType: 'application/pdf', data: pdfOfPages(pages) },
  });

  it('accepts exactly ten pages across several files', async () => {
    const verdict = await guardAiRequest(handwritingCall([pdf(5), pdf(3), page()]), notStaff);
    expect(verdict.ok).toBe(true);
  });

  it('refuses eleven pages, with the split-your-answer message', async () => {
    const verdict = await guardAiRequest(handwritingCall([pdf(6), pdf(5)]), notStaff);
    const error = refused(verdict, 400);
    expect(error).toBe(
      'You can send up to 10 pages at once. Split a longer answer into two uploads.'
    );
  });

  it('counts a long PDF as its pages, even when it is one file', async () => {
    refused(await guardAiRequest(handwritingCall([pdf(11)]), notStaff), 400);
  });

  it('lets staff through the page cap, as it does the other student limits', async () => {
    const verdict = await guardAiRequest(handwritingCall([pdf(12)]), staff);
    expect(verdict.ok).toBe(true);
  });
});
