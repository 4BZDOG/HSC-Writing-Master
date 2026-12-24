import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  generateContentWithRetry,
  progressOf,
  _resetOverloadNotices,
  type EvalProgressEvent,
} from '../../services/aiCore';
import { usualWait } from '../../utils/aiTimings';
import type { EvaluationResult } from '../../types';

/** A streamed reply, cut into pieces of `size` bytes so lines and letters are split. */
const streamed = (lines: object[], size = 1000): Response => {
  const bytes = new TextEncoder().encode(lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
};
const ok = (text = '{}') => ({
  type: 'result',
  status: 200,
  body: { candidates: [{ finishReason: 'STOP' }], text },
});
const request = (contents = 'x') => ({
  provider: 'gemini',
  model: 'gemini-3.1-pro-preview',
  contents,
});

describe('following an AI call', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let heard: EvalProgressEvent[];
  let stop: () => void;

  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    heard = [];
    stop = progressOf('marking').subscribe((event) => heard.push(event));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    _resetOverloadNotices();
  });

  it('reports each stage, with the early marking, and returns the result', async () => {
    fetchMock.mockResolvedValue(
      streamed(
        [
          { type: 'stage', stage: 'thinking' },
          { type: 'ping' },
          { type: 'stage', stage: 'writing', criteria: 2 },
          { type: 'marking', text: '{"mark":5,"tip":"Café"}' },
          { type: 'stage', stage: 'rewriting', words: 45 },
          ok('{"é":1}'),
        ],
        3
      )
    );
    const marking = { overallMark: 5 } as EvaluationResult;
    const readMarking = vi.fn(() => marking);

    const response = await generateContentWithRetry(request(), {
      wait: 'marking',
      withRewrite: true,
      readMarking,
    });

    expect(response.text).toBe('{"é":1}');
    expect(readMarking).toHaveBeenCalledWith('{"mark":5,"tip":"Café"}');
    expect(heard.map((e) => e.phase)).toEqual([
      'started',
      'sending',
      'thinking',
      'writing',
      'rewriting',
      'rewriting',
      'parsing',
      'done',
    ]);
    expect(heard[3].criteria).toBe(2);
    expect(heard[5].words).toBe(45);
    // What came before is still there for a card that is drawn late.
    expect(progressOf('marking').latest()).toMatchObject({ withRewrite: true, marking });
    expect(fetchMock.mock.calls[0][1].headers.Accept).toContain('application/x-ndjson');
  });

  it('says nothing, and asks for no stream, for work nobody is watching', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(ok().body), { headers: { 'Content-Type': 'application/json' } })
    );
    await generateContentWithRetry(request('background'));
    expect(heard).toEqual([]);
    expect(fetchMock.mock.calls[0][1].headers.Accept).toBeUndefined();
  });

  it('still reads a server that answers in plain JSON', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(ok('{"a":1}').body), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const response = await generateContentWithRetry(request('plain'), { wait: 'marking' });
    expect(response.text).toBe('{"a":1}');
  });

  it('moves to another model at once when the first runs out of time', async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(
        streamed([
          { type: 'stage', stage: 'thinking' },
          { type: 'result', status: 504, body: { error: 'the AI model took too long' } },
        ])
      )
      .mockResolvedValueOnce(streamed([ok()]));
    const pending = generateContentWithRetry(request('slow'), { wait: 'marking' });
    // No time passes: there is no pause, and no second try of the slow model.
    await vi.advanceTimersByTimeAsync(0);
    await pending;
    expect(fetchMock.mock.calls.map((call) => JSON.parse(call[1].body).model)).toEqual([
      'gemini-3.1-pro-preview',
      'gemini-3.8-flash',
    ]);
    expect(heard.some((e) => e.phase === 'fallback')).toBe(true);
  });

  it('tries again when the connection drops before the result', async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(streamed([{ type: 'stage', stage: 'writing' }]))
      .mockResolvedValueOnce(streamed([ok('{"b":2}')]));
    const pending = generateContentWithRetry(request('dropped'), { wait: 'marking' });
    await vi.runAllTimersAsync();
    expect((await pending).text).toBe('{"b":2}');
    expect(heard.some((e) => e.phase === 'retrying')).toBe(true);
  });

  it('carries on when the early marking cannot be read', async () => {
    fetchMock.mockResolvedValue(streamed([{ type: 'marking', text: 'nope' }, ok('{"c":3}')]));
    const response = await generateContentWithRetry(request('garbled'), {
      wait: 'marking',
      readMarking: () => {
        throw new Error('garbled');
      },
    });
    expect(response.text).toBe('{"c":3}');
    expect(progressOf('marking').latest().marking).toBeUndefined();
  });

  it('goes quiet about an earlier call once a later one of the same kind begins', () => {
    const first = progressOf('question').begin();
    const second = progressOf('question').begin();
    second({ phase: 'writing', message: '', words: 10 });
    first({ phase: 'done', message: '' });
    expect(progressOf('question').latest()).toMatchObject({ phase: 'writing', words: 10 });
  });

  it('learns the usual time from this device’s own waits', async () => {
    vi.useFakeTimers();
    for (const seconds of [31, 90, 42]) {
      expect(usualWait('marking')).toBeNull();
      fetchMock.mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(streamed([ok()])), seconds * 1000))
      );
      const pending = generateContentWithRetry(request(`took ${seconds}`), { wait: 'marking' });
      await vi.advanceTimersByTimeAsync(seconds * 1000);
      await pending;
    }
    expect(usualWait('marking')).toBe(40);
    expect(usualWait('improve')).toBeNull();
  });
});
