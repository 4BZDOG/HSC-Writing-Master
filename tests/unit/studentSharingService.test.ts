import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The browser side of student sharing (schema §40). It only asks the server,
 * so what matters here is which requests go out, and that nothing a failure
 * causes can reach the student's marking.
 */

const getSupabase = vi.fn();
vi.mock('../../services/supabaseClient', () => ({
  getSupabase: () => getSupabase(),
}));

const resolvePromptRowId = vi.fn();
vi.mock('../../services/contributionService', () => ({
  resolvePromptRowId: (...args: unknown[]) => resolvePromptRowId(...args),
}));

import {
  answerSharingQuestion,
  fetchSharingState,
  setSharingOn,
  shareImprovedWork,
  shareMarkedWork,
} from '../../services/studentSharingService';

const fetchMock = vi.fn();
const PROMPT_ROW = '11111111-2222-4333-8444-555555555555';

/** A signed-in client whose profile reads and updates can be scripted per test. */
const client = (
  overrides: { token?: string | null; readError?: boolean; updated?: number } = {}
) => {
  const token = overrides.token === undefined ? 'token-1' : overrides.token;
  return {
    auth: {
      getSession: async () => ({ data: { session: token ? { access_token: token } : null } }),
      getUser: async () => ({ data: { user: { id: 'student-1' } } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            overrides.readError
              ? { data: null, error: { message: 'column does not exist' } }
              : {
                  data: {
                    role: 'student',
                    sharing_on: false,
                    sharing_asked_at: null,
                    sharing_under_15: false,
                  },
                  error: null,
                },
        }),
      }),
      update: () => ({
        eq: () => ({
          select: async () => ({
            data: overrides.updated === 0 ? [] : [{ id: 'student-1' }],
            error: null,
          }),
        }),
      }),
    }),
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ shared: true }) });
  vi.stubGlobal('fetch', fetchMock);
  resolvePromptRowId.mockResolvedValue(PROMPT_ROW);
  getSupabase.mockResolvedValue(client());
});

const bodies = () =>
  fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));

describe('shareMarkedWork', () => {
  it('sends a human response, and the AI-improved version when there is one', async () => {
    await shareMarkedWork('p1', {
      authorship: 'human',
      improved: { text: 'Better.', mark: 16, band: 5 },
    });
    expect(bodies()).toEqual([
      { action: 'share', promptId: PROMPT_ROW, kind: 'response', authorship: 'human' },
      {
        action: 'share',
        promptId: PROMPT_ROW,
        kind: 'improved',
        text: 'Better.',
        mark: 16,
        band: 5,
      },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/screen-contribution$/);
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer token-1' });
  });

  it('never sends a response a human did not write', async () => {
    await shareMarkedWork('p1', { authorship: 'ai-human' });
    await shareMarkedWork('p1', { authorship: 'ai' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends nothing without a signed-in session', async () => {
    getSupabase.mockResolvedValue(client({ token: null }));
    await shareMarkedWork('p1', { authorship: 'human' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends nothing when the question has no library id', async () => {
    resolvePromptRowId.mockResolvedValueOnce(null);
    await shareMarkedWork('p1', { authorship: 'human' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('swallows a network failure, so the marking is never affected', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(shareMarkedWork('p1', { authorship: 'human' })).resolves.toBeUndefined();
  });
});

describe('shareImprovedWork', () => {
  it('sends an improvement produced on request', async () => {
    await shareImprovedWork('p1', { text: 'Better.', mark: 16, band: 5 });
    expect(bodies()).toEqual([
      {
        action: 'share',
        promptId: PROMPT_ROW,
        kind: 'improved',
        text: 'Better.',
        mark: 16,
        band: 5,
      },
    ]);
  });
});

describe('the switch', () => {
  it('reads the current answers: off, not yet asked, a student', async () => {
    await expect(fetchSharingState()).resolves.toEqual({
      student: true,
      on: false,
      askedAt: null,
      under15: false,
    });
  });

  it('reads nothing when the columns cannot be read, so nothing is shown', async () => {
    getSupabase.mockResolvedValue(client({ readError: true }));
    await expect(fetchSharingState()).resolves.toBeNull();
  });

  it('records a yes from 15 as sharing on, and under 15 as sharing off', async () => {
    await expect(answerSharingQuestion({ share: true, under15: false })).resolves.toBe(true);
    await expect(answerSharingQuestion({ share: false, under15: true })).resolves.toBe(true);
  });

  it('reports a saved change, and a change that matched no row as not saved', async () => {
    await expect(setSharingOn(true)).resolves.toBe(true);
    getSupabase.mockResolvedValue(client({ updated: 0 }));
    await expect(setSharingOn(false)).resolves.toBe(false);
  });

  it('reports a change as not saved when there is no account', async () => {
    getSupabase.mockResolvedValue(null);
    await expect(setSharingOn(false)).resolves.toBe(false);
  });
});
