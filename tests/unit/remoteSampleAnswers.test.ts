import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRemoteSampleAnswers } from '../../services/curriculumService';
import { getSupabase } from '../../services/supabaseClient';

vi.mock('../../services/supabaseClient', () => ({ getSupabase: vi.fn() }));

const answer = {
  id: 'sample-id',
  legacy_id: null,
  prompt_id: 'prompt-id',
  band: 3,
  mark: 4,
  source: 'HSC_EXEMPLAR',
  answer: 'Visible example',
  feedback: null,
  quick_tip: null,
};

const mockQueries = (
  labels: (
    signal: AbortSignal
  ) => Promise<{ data: unknown[] | null; error: { message: string; code?: string } | null }>,
  visibleError: { message: string } | null = null,
  visibleRange: () => Promise<unknown> = async () => ({
    data: visibleError ? null : [answer],
    error: visibleError,
  })
) => {
  const visible = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn(visibleRange),
  };
  const rpc = vi.fn(() => ({
    abortSignal(signal: AbortSignal) {
      return { order: () => ({ range: () => labels(signal) }) };
    },
  }));
  vi.mocked(getSupabase).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: () => visible,
    rpc,
  } as unknown as Awaited<ReturnType<typeof getSupabase>>);
  return { rpc, visible };
};

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('hosted sample loading', () => {
  it('keeps the visible examples available when locked labels fail', async () => {
    const { rpc, visible } = mockQueries(async () => ({
      data: null,
      error: { message: 'Label endpoint unavailable' },
    }));

    await expect(fetchRemoteSampleAnswers('prompt-id')).resolves.toMatchObject([
      { id: 'sample-id', answer: 'Visible example' },
    ]);
    expect(visible.eq).toHaveBeenCalledWith('prompt_id', 'prompt-id');
    expect(rpc).toHaveBeenCalledWith('withheld_sample_answers', { p_prompt_id: 'prompt-id' });
  });

  it('bounds the wait for an optional label query', async () => {
    vi.useFakeTimers();
    const aborted = vi.fn();
    mockQueries(
      (signal) =>
        new Promise((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              aborted();
              resolve({ data: null, error: { message: 'Aborted' } });
            },
            { once: true }
          );
        })
    );

    const loading = fetchRemoteSampleAnswers('prompt-id');
    await vi.advanceTimersByTimeAsync(5000);
    await expect(loading).resolves.toMatchObject([{ answer: 'Visible example' }]);
    expect(aborted).toHaveBeenCalledOnce();
  });

  it('ends a stalled load in the retry state instead of leaving the question loading', async () => {
    vi.useFakeTimers();
    mockQueries(
      async () => ({ data: [], error: null }),
      null,
      () => new Promise(() => {})
    );
    const outcome = expect(fetchRemoteSampleAnswers('prompt-id')).rejects.toThrow(
      'Sample answers could not be loaded'
    );
    await vi.advanceTimersByTimeAsync(15_000);
    await outcome;
  });

  it('still asks the caller to retry if the visible examples fail', async () => {
    mockQueries(async () => ({ data: [], error: null }), { message: 'Visible query unavailable' });
    await expect(fetchRemoteSampleAnswers('prompt-id')).rejects.toThrow(
      'Sample answers could not be loaded'
    );
  });
});
