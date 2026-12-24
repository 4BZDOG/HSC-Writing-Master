import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * The marking endpoint, asked for its progress (api/_lib/progressStream.ts). What matters is
 * that the early marking obeys the same plan rules as the finished one, that a refusal is still
 * a refusal, and that a finished marking is never thrown away with a failed improved answer.
 */
const h = vi.hoisted(() => ({
  runAiProxy: vi.fn(),
  plan: 'plus' as string,
  allowed: true,
  complete: vi.fn(),
  release: vi.fn(),
  refund: vi.fn(),
}));

vi.mock('../../api/_lib/providers', () => ({ runAiProxy: h.runAiProxy }));
vi.mock('../../api/_lib/auth', () => ({
  verifyRequestAuth: async () => ({ ok: true, userId: 'user-1' }),
  extractBearerToken: () => 'token',
}));
vi.mock('../../api/_lib/quota', () => ({
  consumeEvaluation: async () =>
    h.plan === 'free'
      ? { allowed: h.allowed, used: 1, limit: 5, unlimited: false }
      : { allowed: true, used: 0, limit: -1, unlimited: true },
  consumeAiQuota: async () => ({ allowed: true, used: 1, limit: 50 }),
  resolveCallerPlan: async () => h.plan,
  resolveCallerUnlimited: async () => h.plan !== 'free',
  refundEvaluation: h.refund,
  refundAiQuotaUnits: vi.fn(),
  recordAiModelUsage: async () => undefined,
  resolveCallerIsStaff: async () => false,
}));
vi.mock('../../api/_lib/submissionClaims', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/_lib/submissionClaims')>()),
  claimSubmission: async () => ({ state: 'claimed', evaluationSpent: false, aiUnits: 0 }),
  noteSubmissionSpend: async () => undefined,
  completeSubmission: h.complete,
  releaseSubmission: h.release,
}));

import handler from '../../api/gemini';
import { WITHHELD_FEEDBACK } from '../../utils/withheldFeedback';

const marking = {
  overallMark: 5,
  overallBand: 4,
  overallFeedback: 'A sound answer.',
  quickTip: 'Say why.',
  strengths: ['Clear terms'],
  improvements: ['Explain the cause'],
  criteria: [{ criterion: 'Content', mark: 5, maxMark: 8, feedback: 'The secret detail' }],
};
const whole = JSON.stringify({
  ...marking,
  revisedAnswer: { text: 'The better answer', keyChanges: ['Named the cause'] },
});
const early = whole.slice(0, whole.indexOf('The better') + 10);

const request = (accept?: string) => ({
  method: 'POST',
  headers: { authorization: 'Bearer token', ...(accept ? { accept } : {}) },
  body: {
    provider: 'gemini',
    model: 'gemini-3.1-pro-preview',
    __feature: 'evaluation',
    __submissionId: '3f0c8e0e-6f1b-4a55-9d1f-2f6f5f0c1a11',
    contents: { parts: [{ text: 'Mark this' }] },
    config: {},
  },
});
const STREAM = 'application/x-ndjson, application/json';

const makeRes = () => {
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    written: '',
    ended: false,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
    },
    setHeader(name: string, value: string) {
      res.headers[name] = value;
    },
    write(chunk: string) {
      res.written += chunk;
      return true;
    },
    end() {
      res.ended = true;
    },
  };
  return res;
};
const linesOf = (res: ReturnType<typeof makeRes>) =>
  res.written
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

/** The model writes the answer in two pieces, then ends as told. */
const answersWith = (result: unknown, pieces = [early, whole.slice(early.length)]) =>
  h.runAiProxy.mockImplementation(async (_request, _keys, { onText }) => {
    for (const text of pieces) onText?.(text);
    return result;
  });

beforeEach(() => {
  vi.stubEnv('MONETISATION_ENABLED', 'true');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  h.plan = 'plus';
  h.allowed = true;
  for (const mock of [h.runAiProxy, h.complete, h.release, h.refund]) mock.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('POST /api/gemini, asked for progress', () => {
  it('sends the marking before the improved answer, then the whole result', async () => {
    answersWith({ status: 200, body: { text: whole } });
    const res = makeRes();
    await handler(request(STREAM), res);

    const lines = linesOf(res);
    expect(res.headers['Content-Type']).toContain('application/x-ndjson');
    expect(lines[0]).toEqual({ type: 'stage', stage: 'thinking' });
    expect(lines[1].type).toBe('marking');
    expect(JSON.parse(lines[1].text)).toEqual(marking);
    expect(lines[2]).toEqual({ type: 'stage', stage: 'rewriting', criteria: 1, words: 2 });
    expect(lines.at(-1)).toMatchObject({ type: 'result', status: 200, body: { text: whole } });
    expect(res.ended).toBe(true);
    expect(res.body).toBeUndefined();
  });

  it('holds the early marking to the caller’s plan', async () => {
    h.plan = 'free';
    answersWith({ status: 200, body: { text: whole } });
    const res = makeRes();
    await handler(request(STREAM), res);

    // Neither the paid detail nor the improved answer is in any line sent.
    expect(res.written).not.toContain('secret detail');
    expect(res.written).not.toContain('better answer');
    const sent = JSON.parse(linesOf(res).find((line) => line.type === 'marking').text);
    expect(sent.overallMark).toBe(5);
    expect(JSON.stringify(sent)).toContain(WITHHELD_FEEDBACK);
  });

  it('refuses with a status, not a stream', async () => {
    h.plan = 'free';
    h.allowed = false;
    const res = makeRes();
    await handler(request(STREAM), res);
    expect(res.statusCode).toBe(402);
    expect(res.written).toBe('');
    expect(h.runAiProxy).not.toHaveBeenCalled();
  });

  it('keeps a finished marking when only its improved answer fails', async () => {
    answersWith({ status: 504, body: { error: 'too slow' } }, [early]);
    const res = makeRes();
    await handler(request(STREAM), res);

    const result = linesOf(res).at(-1);
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body.text)).toEqual(marking);
    // It is the answer to this submit: saved for a retry, and paid for.
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(h.release).not.toHaveBeenCalled();
    expect(h.refund).not.toHaveBeenCalled();
  });

  it('reports a failure before the marking was finished as one', async () => {
    h.plan = 'free';
    answersWith({ status: 504, body: { error: 'too slow' } }, [whole.slice(0, 60)]);
    const res = makeRes();
    await handler(request(STREAM), res);
    expect(linesOf(res).at(-1)).toEqual({
      type: 'result',
      status: 504,
      body: { error: 'too slow' },
    });
    expect(h.release).toHaveBeenCalledTimes(1);
    expect(h.refund).toHaveBeenCalledTimes(1);
  });

  it('keeps a quiet connection open while the model thinks', async () => {
    vi.useFakeTimers();
    h.runAiProxy.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25_000));
      return { status: 200, body: { text: whole } };
    });
    const res = makeRes();
    const pending = handler(request(STREAM), res);
    await vi.advanceTimersByTimeAsync(25_000);
    await pending;
    expect(linesOf(res).filter((line) => line.type === 'ping')).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('saves the marking of a student who has closed the page', async () => {
    answersWith({ status: 200, body: { text: whole } });
    const res = makeRes();
    res.write = () => {
      throw new Error('socket closed');
    };
    await handler(request(STREAM), res);
    expect(h.complete).toHaveBeenCalledTimes(1);
  });

  it('closes the stream when the call itself breaks', async () => {
    h.runAiProxy.mockRejectedValue(new Error('function stopped'));
    const res = makeRes();
    await expect(handler(request(STREAM), res)).rejects.toThrow('function stopped');
    expect(linesOf(res).at(-1)).toMatchObject({ type: 'result', status: 500 });
    expect(res.ended).toBe(true);
  });

  it('answers in plain JSON for a browser that did not ask', async () => {
    answersWith({ status: 200, body: { text: whole } });
    const res = makeRes();
    await handler(request('*/*'), res);
    expect(res.statusCode).toBe(200);
    expect(res.written).toBe('');
    expect(res.body).toMatchObject({ text: whole });
    expect(h.runAiProxy.mock.calls[0][2]).not.toHaveProperty('onText');
  });

  it('logs the time taken with nothing about the answer or the student', async () => {
    answersWith({
      status: 200,
      body: {
        text: whole,
        __elapsedMs: 31_400,
        usageMetadata: { thoughtsTokenCount: 3900, candidatesTokenCount: 1200 },
      },
    });
    await handler(request(STREAM), makeRes());
    const logged = vi.mocked(console.log).mock.calls.flat().join('\n');
    expect(logged).toMatch(
      /evaluation on gemini-3\.1-pro-preview: .*finished 31\.4s, thinking 3900/
    );
    expect(logged).not.toMatch(/user-1|token |better answer|Mark this/);
  });
});
