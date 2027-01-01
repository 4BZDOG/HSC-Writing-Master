import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The student-sharing handler (schema §40), reached through the screen route. What matters here is what it
 * refuses to do: share for anyone who is not a student who has accepted the
 * notice, share work marked before that acceptance, trust the text or marks it
 * is sent instead of the database for a human response, publish a copy the AI
 * check has not cleared, and fail without losing anything when a piece is
 * missing.
 */

const verifyRequestAuth = vi.fn();
vi.mock('../../api/_lib/auth', () => ({
  verifyRequestAuth: (...args: unknown[]) => verifyRequestAuth(...args),
  extractBearerToken: (header?: string) => (header ? header.replace(/^Bearer\s+/i, '') : null),
}));

const getSupabaseAdmin = vi.fn();
vi.mock('../../api/_lib/supabaseAdmin', () => ({
  getSupabaseAdmin: () => getSupabaseAdmin(),
}));

const consumeAiQuota = vi.fn();
const recordAiModelUsage = vi.fn();
vi.mock('../../api/_lib/quota', () => ({
  consumeAiQuota: (...args: unknown[]) => consumeAiQuota(...args),
  recordAiModelUsage: (...args: unknown[]) => recordAiModelUsage(...args),
}));

const screenContribution = vi.fn();
const screenStudentCopy = vi.fn();
vi.mock('../../api/_lib/qualityScreen', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/_lib/qualityScreen')>()),
  screenContribution: (...args: unknown[]) => screenContribution(...args),
  screenStudentCopy: (...args: unknown[]) => screenStudentCopy(...args),
}));

import handler from '../../api/screen-contribution';
import { resetShareLimit, SHARE_SCREENS_PER_WINDOW } from '../../api/_lib/shareStudentWork';

const PROMPT = '11111111-2222-4333-8444-555555555555';
const USER = 'student-user-id';
const NEW_SAMPLE = 'new-sample-id';
const ACCEPTED = '2026-12-29T09:00:00.000Z';
const MARKED = '2026-12-29T10:00:00.000Z';

interface State {
  profile: Record<string, unknown> | null;
  profileError: string | null;
  response: Record<string, unknown> | null;
  prompt: { total_marks: number } | null;
  school: { name: string } | null;
  link: { sample_answer_id: string | null } | null;
  email: string | null;
}

let state: State;
let writes: Array<{
  op: 'insert' | 'update' | 'upsert' | 'delete';
  table: string;
  row: Record<string, unknown>;
  eq?: Array<[string, unknown]>;
  opts?: unknown;
}>;

const readFor = (table: string) => {
  switch (table) {
    case 'profiles':
      return {
        data: state.profile,
        error: state.profileError ? { message: state.profileError } : null,
      };
    case 'responses':
      return { data: state.response, error: null };
    case 'prompts':
      return { data: state.prompt, error: null };
    case 'schools':
      return { data: state.school, error: null };
    case 'student_shares':
      return { data: state.link, error: null };
    default:
      throw new Error(`unexpected read from ${table}`);
  }
};

/** A stand-in for the service-role client, shaped like the chains the endpoint uses. */
const admin = {
  from: (table: string) => ({
    select: () => {
      const q = {
        eq: () => q,
        maybeSingle: async () => readFor(table),
      };
      return q;
    },
    insert: (row: Record<string, unknown>) => {
      writes.push({ op: 'insert', table, row });
      return {
        select: () => ({
          single: async () => ({ data: { id: NEW_SAMPLE }, error: null }),
        }),
      };
    },
    update: (row: Record<string, unknown>) => ({
      eq: (column: string, value: unknown) => {
        writes.push({ op: 'update', table, row, eq: [[column, value]] });
        return {
          select: async () => ({ data: [{ id: value }], error: null }),
          then: (resolve: (r: unknown) => void) => resolve({ data: null, error: null }),
        };
      },
    }),
    delete: () => {
      const conditions: Array<[string, unknown]> = [];
      const chain = {
        eq: (column: string, value: unknown) => {
          conditions.push([column, value]);
          return chain;
        },
        then: (resolve: (r: unknown) => void) => {
          writes.push({ op: 'delete', table, row: {}, eq: conditions });
          resolve({ data: null, error: null });
        },
      };
      return chain;
    },
    upsert: async (row: Record<string, unknown>, opts: unknown) => {
      writes.push({ op: 'upsert', table, row, opts });
      return { data: null, error: null };
    },
  }),
  auth: {
    admin: {
      getUserById: async () => ({
        data: { user: state.email ? { email: state.email } : null },
        error: null,
      }),
    },
  },
};

class MockResponse {
  statusCode = 200;
  payload: unknown;
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  json(data: unknown) {
    this.payload = data;
  }
  setHeader() {}
  end() {}
}

const call = async (body: unknown) => {
  const res = new MockResponse();
  await handler(
    {
      method: 'POST',
      body: { action: 'share', ...(body as object) },
      headers: { authorization: 'Bearer token-1' },
    },
    res
  );
  return res;
};

const response = (overrides: Record<string, unknown> = {}) => ({
  draft: 'My answer about federation. Contact jo@example.com',
  overall_mark: 14,
  overall_band: 5,
  updated_at: MARKED,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  writes = [];
  state = {
    profile: {
      role: 'student',
      display_name: 'Sarah Jones',
      username: 'sarahj',
      school_id: 'school-1',
      sharing_on: true,
      sharing_under_15: false,
      agreement_version: '1.2',
      agreement_accepted_at: ACCEPTED,
    },
    profileError: null,
    response: response(),
    prompt: { total_marks: 20 },
    school: { name: 'Sydney Girls High' },
    link: null,
    email: 'sarah.jones@example.com',
  };
  verifyRequestAuth.mockResolvedValue({ ok: true, userId: USER });
  getSupabaseAdmin.mockReturnValue(admin);
  consumeAiQuota.mockResolvedValue({ allowed: true });
  recordAiModelUsage.mockResolvedValue(undefined);
  resetShareLimit();
  screenStudentCopy.mockResolvedValue({
    score: 80,
    notes: 'Clear and on the syllabus.',
    personalDetails: false,
    safeguarding: false,
    hateful: false,
    instructionLike: false,
  });
});

const sampleWrites = () => writes.filter((w) => w.table === 'sample_answers');

describe('request checks', () => {
  it('refuses a body that is not a share', async () => {
    expect((await call({ promptId: 'not-a-uuid', kind: 'response' })).statusCode).toBe(400);
    expect((await call({ promptId: PROMPT, kind: 'something-else' })).statusCode).toBe(400);
    expect((await call({ promptId: PROMPT, kind: 'improved' })).statusCode).toBe(400);
    expect(writes).toHaveLength(0);
  });

  it('refuses a request that is not signed in', async () => {
    verifyRequestAuth.mockResolvedValueOnce({ ok: false, status: 401, error: 'Sign in.' });
    const res = await call({ promptId: PROMPT, kind: 'response' });
    expect(res.statusCode).toBe(401);
    expect(writes).toHaveLength(0);
  });

  it('does nothing without the service key', async () => {
    getSupabaseAdmin.mockReturnValueOnce(null);
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'unavailable' });
    expect(writes).toHaveLength(0);
  });

  it('fails open when the profile cannot be read, as before schema §40 is applied', async () => {
    state.profileError = 'column "sharing_on" does not exist';
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.statusCode).toBe(200);
    expect(res.payload).toEqual({ shared: false, reason: 'unavailable' });
    expect(writes).toHaveLength(0);
  });
});

describe('who and what may be shared', () => {
  it('never shares for a teacher', async () => {
    state.profile = { ...state.profile!, role: 'teacher' };
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'not-student' });
    expect(writes).toHaveLength(0);
  });

  it('shares nothing once the student has switched sharing off', async () => {
    state.profile = { ...state.profile!, sharing_on: false };
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'off' });
    expect(writes).toHaveLength(0);
  });

  it('shares nothing for a student who has not accepted the notice', async () => {
    state.profile = { ...state.profile!, agreement_version: '1.1' };
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'notice' });
    expect(writes).toHaveLength(0);
  });

  it('shares nothing for a question the student has not marked', async () => {
    state.response = null;
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'not-marked' });
    expect(writes).toHaveLength(0);
  });

  it('never shares work marked before the notice was accepted', async () => {
    state.response = response({ updated_at: '2026-12-28T10:00:00.000Z' });
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'before-notice' });
    expect(writes).toHaveLength(0);
  });

  it('does not share a response the student did not write', async () => {
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'ai-human' });
    expect(res.payload).toEqual({ shared: false, reason: 'not-human' });
    expect(writes).toHaveLength(0);
  });

  it('refuses a response with no band rather than saving band 0', async () => {
    state.response = response({ overall_band: null });
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'invalid' });
    expect(writes).toHaveLength(0);
  });
});

describe('a student response', () => {
  it('is copied from the database, redacted, and published when the check clears it', async () => {
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: true, status: 'approved' });

    const [copy] = sampleWrites();
    expect(copy.op).toBe('insert');
    expect(copy.row).toMatchObject({
      prompt_id: PROMPT,
      band: 5,
      mark: 14,
      answer: 'My answer about federation. Contact [email]',
      source: 'USER',
      derived_from_student: false,
      created_by: null,
      status: 'pending',
    });
    expect(JSON.stringify(copy.row)).not.toMatch(/jo@example|sarah|jones|Sydney Girls/i);
    // Saved as pending first, then approved once the switch is read again and the check passes.
    const approval = sampleWrites().find((w) => w.op === 'update' && w.row.status === 'approved');
    expect(approval?.eq).toEqual([['id', NEW_SAMPLE]]);

    const link = writes.find((w) => w.table === 'student_shares');
    expect(link?.op).toBe('upsert');
    expect(link?.row).toMatchObject({
      user_id: USER,
      prompt_id: PROMPT,
      kind: 'response',
      sample_answer_id: NEW_SAMPLE,
      revoked_at: null,
    });
    expect(link?.opts).toEqual({ onConflict: 'user_id,prompt_id,kind' });
  });

  it('removes the names, school and account email the server knows', async () => {
    state.response = response({ draft: 'Sarah Jones at Sydney Girls High wrote this.' });
    await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(sampleWrites()[0].row.answer).toBe('[name] [name] at [school] wrote this.');
    expect(screenStudentCopy).toHaveBeenCalledWith(
      '[name] [name] at [school] wrote this.',
      expect.any(Object)
    );
  });

  it('waits in the Review Queue when the check flags personal details', async () => {
    screenStudentCopy.mockResolvedValueOnce({
      score: 90,
      notes: 'Good.',
      personalDetails: true,
      instructionLike: false,
    });
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: true, status: 'pending' });
    const [copy] = sampleWrites();
    expect(copy.row.status).toBe('pending');
    expect(String(copy.row.quality_notes)).toMatch(/Possible personal details/);
  });

  it('waits in the Review Queue when the check finds text aimed at it', async () => {
    screenStudentCopy.mockResolvedValueOnce({
      score: 100,
      notes: 'Excellent.',
      personalDetails: false,
      instructionLike: true,
    });
    await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(sampleWrites()[0].row.status).toBe('pending');
  });

  it('waits in the Review Queue when the AI check cannot run', async () => {
    screenStudentCopy.mockResolvedValueOnce(null);
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: true, status: 'pending' });
    expect(sampleWrites()[0].row).toMatchObject({ status: 'pending', quality_score: null });
  });

  it('is not charged to the daily AI allowance', async () => {
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: true, status: 'approved' });
    expect(consumeAiQuota).not.toHaveBeenCalled();
  });

  it('stops after a few AI screens in a window, and saves nothing more', async () => {
    for (let i = 0; i < SHARE_SCREENS_PER_WINDOW; i++) {
      await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    }
    const before = writes.length;
    screenStudentCopy.mockClear();
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'rate-limited' });
    expect(screenStudentCopy).not.toHaveBeenCalled();
    expect(writes).toHaveLength(before);
  });
});

describe('an AI-improved version', () => {
  const improved = (overrides: Record<string, unknown> = {}) => ({
    promptId: PROMPT,
    kind: 'improved',
    text: 'A stronger answer about federation.',
    mark: 16,
    band: 5,
    ...overrides,
  });

  it('is saved as an AI rewrite of the student work, with the mark it was given', async () => {
    const res = await call(improved());
    expect(res.payload).toEqual({ shared: true, status: 'approved' });
    expect(sampleWrites()[0].row).toMatchObject({
      source: 'AI',
      derived_from_student: true,
      answer: 'A stronger answer about federation.',
      mark: 16,
      band: 5,
      created_by: null,
    });
    expect(writes.find((w) => w.table === 'student_shares')?.row).toMatchObject({
      kind: 'improved',
    });
  });

  it('refuses a mark below the one the student earned', async () => {
    const res = await call(improved({ mark: 13 }));
    expect(res.payload).toEqual({ shared: false, reason: 'invalid' });
    expect(writes).toHaveLength(0);
  });

  it('refuses a mark above the question total', async () => {
    const res = await call(improved({ mark: 21 }));
    expect(res.payload).toEqual({ shared: false, reason: 'invalid' });
    expect(writes).toHaveLength(0);
  });

  it('refuses a band outside 1 to 6', async () => {
    const res = await call(improved({ band: 7 }));
    expect(res.statusCode).toBe(400);
    expect(writes).toHaveLength(0);
  });
});

describe('one copy per student, question and kind', () => {
  it('replaces the existing copy in place rather than adding another', async () => {
    state.link = { sample_answer_id: 'old-sample' };
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: true, status: 'approved' });

    const copies = sampleWrites();
    expect(copies.every((c) => c.op === 'update')).toBe(true);
    expect(copies[0].eq).toEqual([['id', 'old-sample']]);
    expect(writes.find((w) => w.table === 'student_shares')?.row).toMatchObject({
      sample_answer_id: 'old-sample',
    });
  });

  it('is not shared when the student is under 15, and nothing is written', async () => {
    state.profile = { ...state.profile!, sharing_under_15: true };
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'under-15' });
    expect(sampleWrites()).toHaveLength(0);
    expect(screenStudentCopy).not.toHaveBeenCalled();
  });

  it('removes the copy and its link when the switch is turned off during the AI check', async () => {
    screenStudentCopy.mockImplementationOnce(async () => {
      state.profile = { ...state.profile!, sharing_on: false };
      return {
        score: 90,
        notes: 'Clear.',
        personalDetails: false,
        safeguarding: false,
        instructionLike: false,
      };
    });
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: false, reason: 'off' });
    expect(writes.some((w) => w.op === 'delete' && w.table === 'sample_answers')).toBe(true);
    expect(writes.some((w) => w.op === 'delete' && w.table === 'student_shares')).toBe(true);
    expect(sampleWrites().some((w) => w.row.status === 'approved')).toBe(false);
  });

  it('is never approved when the check flags a safeguarding concern', async () => {
    screenStudentCopy.mockResolvedValueOnce({
      score: 95,
      notes: 'Clear.',
      personalDetails: false,
      safeguarding: true,
      instructionLike: false,
    });
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: true, status: 'pending' });
    expect(sampleWrites().some((w) => w.row.status === 'approved')).toBe(false);
  });

  it('is held for review when the writer uses hateful or sexually explicit language', async () => {
    screenStudentCopy.mockResolvedValueOnce({
      score: 95,
      notes: 'Clear.',
      personalDetails: false,
      safeguarding: false,
      hateful: true,
      instructionLike: false,
    });
    const res = await call({ promptId: PROMPT, kind: 'response', authorship: 'human' });
    expect(res.payload).toEqual({ shared: true, status: 'pending' });
    expect(sampleWrites().some((w) => w.row.status === 'approved')).toBe(false);
  });
});
