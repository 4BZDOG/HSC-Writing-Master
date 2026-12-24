import { test, expect, type Page, type Route } from '@playwright/test';
import { deflateSync } from 'zlib';
import { signIn, clearOnboarding, openFirstQuestion } from './support/workspace';

/**
 * The handwritten-answer upload (`handwritingUpload`, Plus), end to end.
 *
 * Who is who in the mock-mode app: `user` is the free tier, so the feature is
 * locked for it. `teacher` holds Plus as a staff perk (getUserPlan returns
 * 'plus' for the teacher role), so nothing is locked and it is the Plus account
 * here. Nothing reaches the real model: every `/api/gemini` call is answered by
 * a page.route stub, and only the handwriting request is answered by this file.
 */

const TRANSCRIPTION = 'Teh mitochondria is the powerhouse.';

/** Timeouts are left at the defaults on purpose: WebKit runs these in CI. */
test.describe.configure({ timeout: 90_000 });

const withoutMotion = async (page: Page): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
};

/**
 * A valid, tiny PNG built in memory, so the spec ships no binary fixture. The
 * CRC is computed here because PNG readers check it; the pixel data is a flat
 * white page, which is all the stub needs the browser to decode.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (bytes: Buffer): number => {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const pngChunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

const makePng = (width: number, height: number): Buffer => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  // Each scanline is a filter byte (0 = none) followed by RGB triples, all white.
  const row = 1 + width * 3;
  const raw = Buffer.alloc(row * height, 255);
  for (let y = 0; y < height; y++) raw[y * row] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
};

const PAGE_PNG = { name: 'page-1.png', mimeType: 'image/png', buffer: makePng(8, 8) };

/** A Gemini-shaped reply, as the stub in markingStub.ts returns one. */
const geminiReply = (payload: unknown) =>
  JSON.stringify({
    text: JSON.stringify(payload),
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: { totalTokenCount: 80 },
  });

/**
 * Answers only the handwriting request. Anything else falls through to the
 * next handler, so this never speaks for a marking call. The request is kept
 * so the spec can check what the browser actually sent.
 */
const stubHandwriting = async (page: Page): Promise<unknown[]> => {
  const sent: unknown[] = [];
  await page.route('**/api/gemini', (route: Route) => {
    const raw = route.request().postData() ?? '';
    let body: { __feature?: string } | null = null;
    try {
      body = JSON.parse(raw);
    } catch {
      body = null;
    }
    if (body?.__feature !== 'handwritingUpload') return route.fallback();
    sent.push(body);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: geminiReply({ text: TRANSCRIPTION, illegibleCount: 0, notes: [] }),
    });
  });
  return sent;
};

const openWriting = async (page: Page, account: 'user' | 'teacher') => {
  await withoutMotion(page);
  await signIn(page, account);
  await clearOnboarding(page);
  await openFirstQuestion(page);
};

const uploadButton = (page: Page) =>
  page.getByRole('button', { name: /upload a photo or pdf of a handwritten answer/i });

/** The offer on the empty writing well. */
const wellPrompt = (page: Page) => page.getByRole('button', { name: /wrote it by hand/i });

/** The writing area: the editor's own textarea, labelled "Your response". */
const writingArea = (page: Page) => page.getByRole('textbox', { name: 'Your response' });

/** Builds a DataTransfer holding one file, for a synthetic drop. */
const fileDataTransfer = (page: Page, file: typeof PAGE_PNG) =>
  page.evaluateHandle(
    ({ name, mimeType, base64 }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name, { type: mimeType }));
      return dt;
    },
    { name: file.name, mimeType: file.mimeType, base64: file.buffer.toString('base64') }
  );

test.describe('the handwritten-answer upload, on a free account', () => {
  test('the empty writing area offers it with the Coming soon lock and opens the upgrade prompt', async ({
    page,
  }) => {
    await openWriting(page, 'user');

    // The toolbar has no room for a locked button (it wrapped the header), so a
    // free account meets the feature on the empty page instead.
    await expect(uploadButton(page)).toHaveCount(0);
    const offer = wellPrompt(page);
    await expect(offer).toBeVisible();
    // Plus is not on sale yet, so its lock reads Coming soon, not Plus.
    await expect(offer).toContainText('Coming soon');

    await offer.click();
    await expect(page.getByRole('dialog').filter({ hasText: 'Handwritten Answers' })).toBeVisible();
    // The transcription dialog never opens for a locked account.
    await expect(page.getByRole('dialog', { name: 'Handwritten answer', exact: true })).toHaveCount(
      0
    );
  });

  test('dropping a page on the writing area opens the upgrade prompt, not the dialog', async ({
    page,
  }) => {
    await openWriting(page, 'user');

    const dataTransfer = await fileDataTransfer(page, PAGE_PNG);
    await writingArea(page).dispatchEvent('drop', { dataTransfer });

    await expect(page.getByRole('dialog').filter({ hasText: 'Handwritten Answers' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Handwritten answer', exact: true })).toHaveCount(
      0
    );
  });
});

test.describe('the handwritten-answer upload, on a Plus account', () => {
  test('transcribes a page, shows it for review and inserts it verbatim', async ({ page }) => {
    const sent = await stubHandwriting(page);
    await openWriting(page, 'teacher');

    await uploadButton(page).click();
    const dialog = page.getByRole('dialog', { name: 'Handwritten answer', exact: true });
    await expect(dialog).toBeVisible();

    await dialog.locator('input[type="file"]').setInputFiles(PAGE_PNG);
    await expect(dialog.getByRole('list', { name: 'Pages to transcribe' })).toContainText(
      'page-1.png'
    );

    await dialog.getByRole('button', { name: 'Transcribe', exact: true }).click();

    // Review: the transcription, spelling left as the student wrote it.
    const transcribed = dialog.getByRole('textbox', { name: 'Transcribed text' });
    await expect(transcribed).toHaveValue(TRANSCRIPTION);
    // Focus stays in the dialog. The Transcribe button is replaced while the page is
    // read, and focus used to fall to the page behind the modal.
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')))
      .toBe(true);

    // The request the browser sent: Gemini, the feature key, and the page as inline data.
    expect(sent).toHaveLength(1);
    const request = sent[0] as {
      provider: string;
      __feature: string;
      contents: {
        parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
      };
    };
    expect(request.provider).toBe('gemini');
    expect(request.__feature).toBe('handwritingUpload');
    const inline = request.contents.parts.filter((part) => part.inlineData);
    expect(inline).toHaveLength(1);
    expect(inline[0].inlineData?.mimeType).toBe('image/jpeg');
    expect(inline[0].inlineData?.data.length).toBeGreaterThan(0);

    // The writing area was empty, so the only apply action is "Use this text".
    await dialog.getByRole('button', { name: 'Use this text' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(writingArea(page)).toHaveValue(TRANSCRIPTION);
  });

  test('dropping a page on the writing area opens the dialog with it listed', async ({ page }) => {
    await openWriting(page, 'teacher');

    const dataTransfer = await fileDataTransfer(page, PAGE_PNG);
    await writingArea(page).dispatchEvent('drop', { dataTransfer });

    const dialog = page.getByRole('dialog', { name: 'Handwritten answer', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Pages to transcribe' })).toContainText(
      'page-1.png'
    );
    // Text is still refused on the same area: nothing is inserted by the drop.
    await expect(writingArea(page)).toHaveValue('');
  });
});
