import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const generateContentStreamMock = vi.fn();
const generateContentMock = vi.fn();
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = {
      generateContent: generateContentMock,
      generateContentStream: generateContentStreamMock,
    };
  },
}));

import { runGeminiProxy } from '../../api/_lib/generate';
import {
  FIRST_WORDS_TIMEOUT_MS,
  LONG_PROVIDER_TIMEOUT_MS,
  PROVIDER_TIMEOUT_MS,
} from '../../api/_lib/providerTimeout';

const piece = (text: string, extra: object = {}) => ({
  candidates: [{ content: { role: 'model', parts: [{ text }] }, ...extra }],
});
const streamOf = (...chunks: object[]) =>
  (async function* () {
    yield* chunks;
  })();
/** A stream that writes nothing more until it is aborted. */
const stuckAfter = (signal: AbortSignal, ...chunks: object[]) =>
  (async function* () {
    yield* chunks;
    await new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  })();

beforeEach(() => {
  generateContentStreamMock.mockReset();
  generateContentMock.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('runGeminiProxy, streamed', () => {
  it('passes each piece on, and returns the answer in the shape of an unstreamed call', async () => {
    const usageMetadata = { totalTokenCount: 9, thoughtsTokenCount: 4 };
    generateContentStreamMock.mockResolvedValue(
      streamOf(
        { candidates: [{ content: { parts: [{ text: 'hmm', thought: true }] } }] },
        piece('{"a"'),
        piece(':1}', { finishReason: 'STOP' }),
        { usageMetadata }
      )
    );
    const heard: string[] = [];

    const result = await runGeminiProxy(
      'key',
      { contents: 'x', config: { temperature: 0.2 } },
      { onText: (text) => heard.push(text) }
    );

    expect(heard).toEqual(['{"a"', ':1}']);
    expect(result).toMatchObject({
      status: 200,
      body: {
        text: '{"a":1}',
        usageMetadata,
        candidates: [
          { finishReason: 'STOP', content: { role: 'model', parts: [{ text: '{"a":1}' }] } },
        ],
      },
    });
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(generateContentStreamMock.mock.calls[0][0]).toMatchObject({
      contents: 'x',
      config: { temperature: 0.2 },
    });
  });

  it('calls an answer that breaks off a failure, so it is tried again', async () => {
    generateContentStreamMock.mockResolvedValue(streamOf(piece('{"a"')));
    const result = await runGeminiProxy('key', { contents: 'x' }, { onText: () => {} });
    expect(result.status).toBe(502);
  });

  it('maps an SDK error to its status', async () => {
    generateContentStreamMock.mockRejectedValue(Object.assign(new Error('busy'), { status: 503 }));
    const result = await runGeminiProxy('key', { contents: 'x' }, { onText: () => {} });
    expect(result.status).toBe(503);
  });

  it('gives up early on a model that has not started writing', async () => {
    vi.useFakeTimers();
    generateContentStreamMock.mockImplementation(async ({ config }) =>
      stuckAfter(config.abortSignal)
    );
    const pending = runGeminiProxy(
      'key',
      { contents: 'x' },
      { onText: () => {}, timeoutMs: LONG_PROVIDER_TIMEOUT_MS }
    );
    await vi.advanceTimersByTimeAsync(FIRST_WORDS_TIMEOUT_MS);
    expect((await pending).status).toBe(504);
  });

  it('gives one that is writing its full time', async () => {
    vi.useFakeTimers();
    generateContentStreamMock.mockImplementation(async ({ config }) =>
      stuckAfter(config.abortSignal, piece('{'))
    );
    let settled = false;
    const pending = runGeminiProxy(
      'key',
      { contents: 'x' },
      { onText: () => {}, timeoutMs: LONG_PROVIDER_TIMEOUT_MS }
    ).finally(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(LONG_PROVIDER_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).status).toBe(504);
  });

  it('keeps the shorter limit for a caller that asks for nothing', async () => {
    vi.useFakeTimers();
    generateContentMock.mockReturnValue(new Promise(() => {}));
    const pending = runGeminiProxy('key', { contents: 'x' });
    await vi.advanceTimersByTimeAsync(PROVIDER_TIMEOUT_MS);
    expect((await pending).status).toBe(504);
  });
});
