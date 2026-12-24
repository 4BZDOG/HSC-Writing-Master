import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { evaluateAnswer } from '../../services/geminiService';
import { apiGuard } from '../../services/aiCore';
import type { Prompt, PromptVerb } from '../../types';

/**
 * The browser side of one charge per marking submit (schema §36). Each marking is one
 * deliberate submit with its own id, and the retries aiCore makes reuse that id. A
 * retry that finds the first attempt still running waits for it, and is not counted
 * as a fault by the circuit breaker.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const evaluationJson = {
  overallMark: 7,
  overallBand: 5,
  overallFeedback: 'Strong response.',
  quickTip: 'Add a case study.',
  strengths: ['Clear terminology'],
  improvements: ['Add more depth'],
  criteria: [{ criterion: 'Accuracy', mark: 4, maxMark: 5, feedback: 'Good' }],
};

const proxyOk = () =>
  ({
    ok: true,
    status: 200,
    json: async () => ({
      text: JSON.stringify(evaluationJson),
      candidates: [{ finishReason: 'STOP' }],
      usageMetadata: { totalTokenCount: 100 },
    }),
  }) as unknown as Response;

const proxyInProgress = () =>
  ({
    ok: false,
    status: 409,
    json: async () => ({
      error: 'Your answer is still being marked. It will not be charged again.',
      code: 'marking_in_progress',
      retryAfterMs: 3000,
    }),
  }) as unknown as Response;

const basePrompt: Prompt = {
  id: 'p1',
  question: 'Analyse the key steps involved in DNA replication.',
  totalMarks: 10,
  verb: 'Analyse' as PromptVerb,
  scenario: '',
  markingCriteria: 'Award marks for correct sequence and terminology.',
  keywords: ['helicase', 'polymerase'],
  linkedOutcomes: [],
  sampleAnswers: [],
  isPastHSC: false,
};

const sentBody = (call: unknown[]) =>
  JSON.parse((call[1] as RequestInit).body as string) as { __submissionId?: string };

describe('marking submit ids on the client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    apiGuard.reset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    apiGuard.reset();
  });

  it('sends one id per submit, and the retry of a submit reuses it', async () => {
    fetchMock.mockResolvedValueOnce(proxyInProgress()).mockResolvedValueOnce(proxyOk());

    const pending = evaluateAnswer('My answer about DNA replication.', basePrompt);
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(result.overallMark).toBe(7);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = sentBody(fetchMock.mock.calls[0]).__submissionId;
    const retry = sentBody(fetchMock.mock.calls[1]).__submissionId;
    expect(first).toMatch(UUID);
    expect(retry).toBe(first);
  });

  it('gives a deliberate second submit a fresh id', async () => {
    fetchMock.mockResolvedValue(proxyOk());

    await evaluateAnswer('First attempt.', basePrompt);
    await evaluateAnswer('Second attempt, after Try again.', basePrompt);

    const [a, b] = fetchMock.mock.calls.map((call) => sentBody(call).__submissionId);
    expect(a).toMatch(UUID);
    expect(b).toMatch(UUID);
    expect(b).not.toBe(a);
  });

  it('waits for a submit that is still being marked, without counting it as a fault', async () => {
    fetchMock
      .mockResolvedValueOnce(proxyInProgress())
      .mockResolvedValueOnce(proxyInProgress())
      .mockResolvedValueOnce(proxyOk());

    const pending = evaluateAnswer('Answer.', basePrompt);
    await vi.runAllTimersAsync();
    await pending;

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(apiGuard.getStatus().errorCount).toBe(0);
    expect(apiGuard.getStatus().isBlocked).toBe(false);
  });

  it('stops waiting after a bounded time and says the answer is still being marked', async () => {
    fetchMock.mockResolvedValue(proxyInProgress());

    const pending = evaluateAnswer('Answer.', basePrompt).catch((e: Error) => e);
    await vi.runAllTimersAsync();
    const error = await pending;

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/still being marked/i);
    // The first request, then 30 waits: the wait is bounded, and the charge is not repeated.
    expect(fetchMock).toHaveBeenCalledTimes(31);
  });

  it('does not retry, reroute or count a fault when the daily allowance cannot be read', async () => {
    // The fallback allowance clears in minutes, so retries would only spend it, and a
    // sibling model would be refused the same way (api/_lib/quota.ts).
    fetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        error: 'The AI service is busy right now. Try again in a minute or two.',
        code: 'quota_unavailable',
      }),
    } as unknown as Response);

    const outcome = evaluateAnswer('The answer.', basePrompt).catch((e: Error) => e);
    await vi.runAllTimersAsync();

    expect(((await outcome) as Error).message).toMatch(/try again in a minute or two/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(apiGuard.getStatus().errorCount).toBe(0);
  });
});
