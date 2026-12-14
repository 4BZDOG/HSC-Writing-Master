import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { EvaluationResult } from '../../types';

// --- Mocks: a chainable Supabase stub + toggleable "remote" mode ------------
const getUserMock = vi.fn();
const updateEqEqMock = vi.fn();
const resolvePromptRowIdMock = vi.fn();
const resolvePromptRowIdsMock = vi.fn();
/** The `.select().eq().in()` chain fetchMyAttempts uses to read its own rows. */
const selectEqInMock = vi.fn();
const isRemoteMock = vi.fn();
const rpcMock = vi.fn();

vi.mock('../../services/supabaseClient', () => ({
  getSupabase: async () => ({
    auth: { getUser: (...a: unknown[]) => getUserMock(...a) },
    rpc: (name: string, args: unknown) => rpcMock(name, args),
    from: (table: string) => ({
      select: (columns: string) => ({
        eq: (col: string, value: unknown) => ({
          in: (inCol: string, values: unknown[]) =>
            selectEqInMock({ table, columns, col, value, inCol, values }),
        }),
      }),
      update: (payload: unknown) => ({
        eq: () => ({ eq: () => updateEqEqMock(payload) }),
      }),
    }),
  }),
}));
vi.mock('../../services/curriculumService', () => ({
  isCurriculumRemote: () => isRemoteMock(),
}));
vi.mock('../../services/contributionService', () => ({
  resolvePromptRowId: (...a: unknown[]) => resolvePromptRowIdMock(...a),
  resolvePromptRowIds: (...a: unknown[]) => resolvePromptRowIdsMock(...a),
}));

import {
  persistResponse,
  fetchMyAttempts,
  clearAttemptCache,
  saveResponseFeedback,
  fetchClassAnalytics,
  fetchResponseStudents,
  fetchStudentProgress,
  fetchMyClasses,
} from '../../services/responseService';

const result: EvaluationResult = {
  overallMark: 7,
  overallBand: 5,
  overallFeedback: 'Solid.',
  strengths: ['clear'],
  improvements: ['depth'],
  criteria: [],
};

const attempt = {
  owner: 'me',
  id: 'attempt-id',
  promptAppId: 'p1',
  totalMarks: 8,
  at: '2026-12-14T01:00:00Z',
  draft: 'answer',
  wordCount: 1,
  result,
};

describe('persistResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: 'me' } }, error: null });
    resolvePromptRowIdMock.mockResolvedValue('prompt-uuid');
    isRemoteMock.mockReturnValue(true);
    rpcMock.mockResolvedValue({ error: null });
  });

  it.each([
    [-3, 0],
    [4.9, 4],
    [NaN, 0],
  ])('normalises a word count of %s to %s', async (wordCount, expected) => {
    await persistResponse({ ...attempt, wordCount });
    expect(rpcMock).toHaveBeenCalledWith(
      'save_marked_attempt',
      expect.objectContaining({ p_words: expected })
    );
  });

  it('never touches the client on Pages', async () => {
    isRemoteMock.mockReturnValue(false);
    expect(await persistResponse(attempt)).toBe(false);
    expect(getUserMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });
  it('keeps the attempt pending for a missing or changed account or unresolved prompt', async () => {
    getUserMock
      .mockResolvedValueOnce({ data: { user: null } })
      .mockResolvedValueOnce({ data: { user: { id: 'other' } } });
    resolvePromptRowIdMock.mockResolvedValue(null);
    for (let i = 0; i < 3; i++) expect(await persistResponse(attempt)).toBe(false);
    expect(resolvePromptRowIdMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).not.toHaveBeenCalled();
  });
  it('submits both rows in one call and reuses the attempt id and original date on retry', async () => {
    rpcMock
      .mockRejectedValueOnce(new Error('lost reply'))
      .mockResolvedValueOnce({ error: { message: 'failed' } });
    expect(await persistResponse(attempt)).toBe(false);
    expect(await persistResponse(attempt)).toBe(false);
    expect(await persistResponse(attempt)).toBe(true);
    expect(rpcMock).toHaveBeenCalledTimes(3);
    for (const call of rpcMock.mock.calls)
      expect(call).toEqual([
        'save_marked_attempt',
        {
          p_owner: 'me',
          p_prompt: 'prompt-uuid',
          p_at: attempt.at,
          p_total: 8,
          p_attempt: attempt.id,
          p_draft: 'answer',
          p_words: 1,
          p_result: result,
        },
      ]);
  });
});

describe('saveResponseFeedback', () => {
  beforeEach(() => {
    getUserMock.mockReset();
    updateEqEqMock.mockReset();
    resolvePromptRowIdMock.mockReset();
    isRemoteMock.mockReset();
    updateEqEqMock.mockResolvedValue({ error: null });
  });

  it('updates the stored response with the rating', async () => {
    isRemoteMock.mockReturnValue(true);
    getUserMock.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    resolvePromptRowIdMock.mockResolvedValue('prompt-uuid');
    await saveResponseFeedback('prompt-app-id', {
      rating: 'positive',
      reason: 'helpful',
      timestamp: 123,
    });
    expect(updateEqEqMock).toHaveBeenCalledTimes(1);
    expect(updateEqEqMock.mock.calls[0][0]).toMatchObject({
      user_feedback: { rating: 'positive', reason: 'helpful', timestamp: 123 },
    });
  });

  it('no-ops in local mode', async () => {
    isRemoteMock.mockReturnValue(false);
    await saveResponseFeedback('p', { rating: 'negative', reason: '', timestamp: 1 });
    expect(updateEqEqMock).not.toHaveBeenCalled();
  });
});

/**
 * The class-scope argument (schema §19) has one property worth pinning: it must
 * be OMITTED, not sent as null, when no class is selected. PostgREST resolves
 * overloads by argument name, so naming `p_class_id` against a database that
 * predates §19 fails the call outright instead of falling back to the unscoped
 * function — which would break Class Insights for anyone running the client
 * ahead of the migration.
 */
describe('class-scoped analytics arguments', () => {
  beforeEach(() => {
    rpcMock.mockReset();
    rpcMock.mockResolvedValue({ data: null, error: null });
  });

  it('omits p_class_id entirely when no class is selected', async () => {
    await fetchClassAnalytics(30);
    expect(rpcMock).toHaveBeenCalledWith('get_class_analytics', { p_days: 30 });
    expect(rpcMock.mock.calls[0][1]).not.toHaveProperty('p_class_id');
  });

  it('omits p_class_id when passed null or undefined explicitly', async () => {
    await fetchClassAnalytics(30, null);
    await fetchClassAnalytics(30, undefined);
    for (const call of rpcMock.mock.calls) {
      expect(call[1]).not.toHaveProperty('p_class_id');
    }
  });

  it('sends p_class_id when a class is selected', async () => {
    await fetchClassAnalytics(90, 'class-uuid-1');
    expect(rpcMock).toHaveBeenCalledWith('get_class_analytics', {
      p_days: 90,
      p_class_id: 'class-uuid-1',
    });
  });

  it('applies the same rule to the roster and to per-student progress', async () => {
    await fetchResponseStudents(30);
    expect(rpcMock).toHaveBeenLastCalledWith('get_response_students', { p_days: 30 });

    await fetchResponseStudents(30, 'c1');
    expect(rpcMock).toHaveBeenLastCalledWith('get_response_students', {
      p_days: 30,
      p_class_id: 'c1',
    });

    rpcMock.mockResolvedValue({ data: { username: 'x', byVerb: [], totals: {} }, error: null });
    await fetchStudentProgress('jsmith', 30);
    expect(rpcMock).toHaveBeenLastCalledWith('get_student_progress', {
      p_username: 'jsmith',
      p_days: 30,
    });

    await fetchStudentProgress('jsmith', 30, 'c2');
    expect(rpcMock).toHaveBeenLastCalledWith('get_student_progress', {
      p_username: 'jsmith',
      p_days: 30,
      p_class_id: 'c2',
    });
  });

  it('returns the empty analytics shape rather than null', async () => {
    const data = await fetchClassAnalytics(30);
    expect(data.byVerb).toEqual([]);
    expect(data.byTopic).toEqual([]);
    expect(data.totals.total_attempts).toBe(0);
  });

  it('surfaces an analytics error rather than swallowing it', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'nope' } });
    await expect(fetchClassAnalytics(30)).rejects.toThrow(/nope/);
  });

  it('degrades to an empty class list on a pre-§19 database', async () => {
    // list_my_classes does not exist there. A thrown error would surface as a
    // toast the user cannot act on; an empty list just means "no class filter".
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'function public.list_my_classes() does not exist' },
    });
    await expect(fetchMyClasses()).resolves.toEqual([]);
    warn.mockRestore();
  });

  it('returns the classes the caller teaches', async () => {
    rpcMock.mockResolvedValue({
      data: [{ id: 'c1', name: 'Year 12 A', year: 12, school: 'Riverbank', students: 12 }],
      error: null,
    });
    const classes = await fetchMyClasses();
    expect(classes).toHaveLength(1);
    expect(classes[0].name).toBe('Year 12 A');
  });
});

describe('fetchMyAttempts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAttemptCache();
    isRemoteMock.mockReturnValue(true);
    getUserMock.mockResolvedValue({ data: { user: { id: 'me' } }, error: null });
  });

  it('stays silent in local mode, where there is no identity to ask about', async () => {
    isRemoteMock.mockReturnValue(false);
    expect((await fetchMyAttempts(['p1'])).size).toBe(0);
    expect(resolvePromptRowIdsMock).not.toHaveBeenCalled();
  });

  it('asks for marks only, for its own rows only', async () => {
    resolvePromptRowIdsMock.mockResolvedValue(new Map([['p1', 'row-1']]));
    selectEqInMock.mockResolvedValue({ data: [], error: null });

    await fetchMyAttempts(['p1']);

    const call = selectEqInMock.mock.calls[0][0];
    expect(call.table).toBe('responses');
    // Never the draft: the picker needs a number, not a student's writing.
    expect(call.columns).not.toMatch(/draft|evaluation/);
    expect(call).toMatchObject({ col: 'user_id', value: 'me', inCol: 'prompt_id' });
  });

  it('keys the marks back to the app ids the caller asked with', async () => {
    resolvePromptRowIdsMock.mockResolvedValue(
      new Map([
        ['p1', 'row-1'],
        ['p2', 'row-2'],
      ])
    );
    selectEqInMock.mockResolvedValue({
      data: [{ prompt_id: 'row-1', overall_mark: 4, overall_band: 3, updated_at: '2026-05-01' }],
      error: null,
    });

    const attempts = await fetchMyAttempts(['p1', 'p2']);

    expect(attempts.get('p1')).toEqual({
      promptId: 'p1',
      mark: 4,
      band: 3,
      attemptedAt: '2026-05-01',
    });
    // An unanswered question is absent, not present-with-nulls.
    expect(attempts.has('p2')).toBe(false);
  });

  it('reports no attempts rather than throwing at the picker', async () => {
    resolvePromptRowIdsMock.mockRejectedValue(new Error('connection reset'));
    await expect(fetchMyAttempts(['p1'])).resolves.toEqual(new Map());
  });
});

describe('the attempt cache', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAttemptCache();
    isRemoteMock.mockReturnValue(true);
    getUserMock.mockResolvedValue({ data: { user: { id: 'me' } }, error: null });
    resolvePromptRowIdsMock.mockResolvedValue(new Map([['p1', 'row-1']]));
    selectEqInMock.mockResolvedValue({
      data: [{ prompt_id: 'row-1', overall_mark: 4, overall_band: 3, updated_at: '2026-05-01' }],
      error: null,
    });
  });

  it('asks once for a set of questions, however often the picker re-renders', async () => {
    const first = await fetchMyAttempts(['p1', 'p2']);
    const second = await fetchMyAttempts(['p1', 'p2']);

    expect(selectEqInMock).toHaveBeenCalledTimes(1);
    expect(second.get('p1')).toEqual(first.get('p1'));
  });

  it('never returns another account’s marks for the same prompt set', async () => {
    await fetchMyAttempts(['p1']);
    getUserMock.mockResolvedValue({ data: { user: { id: 'other' } } });
    selectEqInMock.mockResolvedValue({ data: [], error: null });
    expect((await fetchMyAttempts(['p1'])).size).toBe(0);
    expect(selectEqInMock).toHaveBeenCalledTimes(2);
  });

  it('does not care what order the ids arrive in', async () => {
    await fetchMyAttempts(['p1', 'p2']);
    await fetchMyAttempts(['p2', 'p1']);
    expect(selectEqInMock).toHaveBeenCalledTimes(1);
  });

  it('still asks for a set it has not seen', async () => {
    await fetchMyAttempts(['p1', 'p2']);
    await fetchMyAttempts(['p1', 'p3']);
    expect(selectEqInMock).toHaveBeenCalledTimes(2);
  });

  it('forgets everything the moment the student marks something', async () => {
    await fetchMyAttempts(['p1', 'p2']);
    // A mark the picker is about to display: serving the pre-answer state here
    // would show a question as unattempted straight after answering it.
    resolvePromptRowIdMock.mockResolvedValue('row-1');
    rpcMock.mockResolvedValue({ error: null });
    await persistResponse(attempt);

    await fetchMyAttempts(['p1', 'p2']);
    expect(selectEqInMock).toHaveBeenCalledTimes(2);
  });
});
