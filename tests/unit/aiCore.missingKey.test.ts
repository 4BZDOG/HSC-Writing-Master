import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { evaluateAnswer } from '../../services/geminiService';
import { apiGuard } from '../../services/aiCore';
import type { Prompt, PromptVerb } from '../../types';

/** A server with no key for the engine answers 500. No retry can change that. */

const proxyError = (error: string) =>
  ({ ok: false, status: 500, json: async () => ({ error }) }) as unknown as Response;

const prompt: Prompt = {
  id: 'p1',
  question: 'Analyse the key steps involved in DNA replication.',
  totalMarks: 10,
  verb: 'Analyse' as PromptVerb,
  scenario: '',
  markingCriteria: 'Award marks for correct sequence and terminology.',
  keywords: ['helicase'],
  linkedOutcomes: [],
  sampleAnswers: [],
  isPastHSC: false,
};

describe('an engine with no key on the server', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    apiGuard.reset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    apiGuard.reset();
  });

  it('is reported at once, in words a student can use', async () => {
    fetchMock.mockResolvedValue(proxyError('Server is missing GEMINI_API_KEY configuration.'));

    const marking = evaluateAnswer('My answer.', prompt);
    await expect(marking).rejects.toThrow(/unavailable right now/);
    await expect(marking).rejects.not.toThrow(/GEMINI/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('leaves any other 500 to the retries', async () => {
    fetchMock.mockResolvedValue(proxyError('Internal error'));

    const marking = evaluateAnswer('My answer.', prompt).catch((e: Error) => e);
    await vi.runAllTimersAsync();
    await marking;
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
  });
});
