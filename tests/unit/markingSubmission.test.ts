import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * One charge per marking submit (schema §36, api/_lib/submissionClaims.ts). The
 * claim functions are backed here by an in-memory copy of the database's rules,
 * so these tests exercise the handler and the Node glue together. The SQL itself is
 * tested by supabase/tests/marking_submission_tests.sql.
 */

const h = vi.hoisted(() => {
  const HOUR = 60 * 60 * 1000;
  const clock = { now: 0 };
  const rows = new Map<string, Record<string, unknown>>();
  const failing = new Set<string>();

  const rpc = async (name: string, args: Record<string, unknown>) => {
    if (failing.has(name)) return { data: null, error: { message: 'simulated outage' } };
    const key = `${args.p_user}/${args.p_submission}`;
    if (name === 'claim_marking_submission') {
      for (const [k, r] of rows) if ((r.expiresAt as number) < clock.now) rows.delete(k);
      const lease = ((args.p_lease_seconds as number) ?? 90) * 1000;
      const row = rows.get(key);
      if (!row) {
        rows.set(key, {
          status: 'running',
          leaseUntil: clock.now + lease,
          evaluationSpent: false,
          aiUnits: 0,
          result: null,
          expiresAt: clock.now + HOUR,
        });
        return { data: { state: 'claimed', evaluation_spent: false, ai_units: 0 }, error: null };
      }
      if (row.status === 'succeeded') {
        return { data: { state: 'replay', result: row.result }, error: null };
      }
      if ((row.leaseUntil as number) > clock.now) {
        return { data: { state: 'in_progress' }, error: null };
      }
      row.leaseUntil = clock.now + lease;
      return {
        data: {
          state: 'claimed',
          evaluation_spent: row.evaluationSpent,
          ai_units: row.aiUnits,
        },
        error: null,
      };
    }
    const row = rows.get(key);
    if (name === 'note_marking_spend') {
      if (!row || row.status !== 'running') return { data: false, error: null };
      row.evaluationSpent = (row.evaluationSpent as boolean) || args.p_evaluation === true;
      row.aiUnits = Math.max(row.aiUnits as number, (args.p_ai_units as number) ?? 0);
      return { data: true, error: null };
    }
    if (name === 'complete_marking_submission') {
      if (!row || row.status !== 'running') return { data: false, error: null };
      Object.assign(row, {
        status: 'succeeded',
        result: args.p_result,
        leaseUntil: null,
        expiresAt: clock.now + HOUR,
      });
      return { data: true, error: null };
    }
    if (name === 'release_marking_submission') {
      if (!row || row.status !== 'running') return { data: false, error: null };
      rows.delete(key);
      return { data: true, error: null };
    }
    throw new Error(`unexpected rpc ${name}`);
  };

  return {
    clock,
    rows,
    failing,
    rpc,
    consumeEvaluationMock: vi.fn(),
    consumeAiQuotaMock: vi.fn(),
    runAiProxyMock: vi.fn(),
    resolveCallerPlanMock: vi.fn(),
    resolveCallerUnlimitedMock: vi.fn(),
    refundEvaluationMock: vi.fn(),
    refundAiQuotaUnitsMock: vi.fn(),
  };
});

vi.mock('../../api/_lib/supabaseAdmin', () => ({
  getSupabaseAdmin: () => ({
    rpc: (name: string, args: Record<string, unknown>) => h.rpc(name, args),
  }),
}));

vi.mock('../../api/_lib/quota', () => ({
  consumeEvaluation: (...args: unknown[]) => h.consumeEvaluationMock(...args),
  consumeAiQuota: (...args: unknown[]) => h.consumeAiQuotaMock(...args),
  resolveCallerPlan: (...args: unknown[]) => h.resolveCallerPlanMock(...args),
  resolveCallerUnlimited: (...args: unknown[]) => h.resolveCallerUnlimitedMock(...args),
  refundEvaluation: (...args: unknown[]) => h.refundEvaluationMock(...args),
  refundAiQuotaUnits: (...args: unknown[]) => h.refundAiQuotaUnitsMock(...args),
  recordAiModelUsage: async () => undefined,
  resolveCallerIsStaff: async () => false,
  isQuotaEnabled: () => true,
}));

vi.mock('../../api/_lib/auth', () => ({
  verifyRequestAuth: async () => ({ ok: true, userId: 'user-1' }),
  extractBearerToken: () => 'token',
}));

vi.mock('../../api/_lib/providers', () => ({
  runAiProxy: (...args: unknown[]) => h.runAiProxyMock(...args),
}));

import handler from '../../api/gemini';

const makeRes = () => ({
  statusCode: 0,
  body: undefined as unknown,
  status(code: number) {
    this.statusCode = code;
    return this;
  },
  json(data: unknown) {
    this.body = data;
  },
  setHeader() {},
});

const post = (body: Record<string, unknown>) => ({
  method: 'POST',
  headers: { authorization: 'Bearer t' },
  body,
});

const K1 = '6f1c2a54-8b1e-4c63-9a0e-2d7f5b8e1a01';
const K2 = '6f1c2a54-8b1e-4c63-9a0e-2d7f5b8e1a02';

const submit = (submissionId?: string) => ({
  provider: 'gemini',
  model: 'gemini-3-flash-preview',
  __feature: 'evaluation',
  ...(submissionId === undefined ? {} : { __submissionId: submissionId }),
});

const markingResult = {
  overallMark: 7,
  overallBand: 5,
  overallFeedback: 'Sound response.',
  quickTip: 'Name the term first.',
  strengths: ['Clear thesis'],
  improvements: ['Sustain the judgement'],
  criteria: [{ criterion: 'Analysis', mark: 4, maxMark: 6, feedback: 'Secret paid detail.' }],
  revisedAnswer: 'A band 6 rewrite…',
};

/** A provider's answer as every adapter sends it: in `candidates`, and again as `text`. */
const providerOk = () => {
  const text = JSON.stringify(markingResult);
  return { status: 200, body: { candidates: [{ content: { parts: [{ text }] } }], text } };
};

/** The marking the caller was sent. The app reads `text`, so both copies must agree. */
const markingTextFrom = (body: unknown): string => {
  const sent = body as {
    text: string;
    candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
  };
  expect(sent.candidates[0].content.parts[0].text).toBe(sent.text);
  return sent.text;
};

const FREE_VERDICT = { allowed: true, used: 1, limit: 5, unlimited: false };

beforeEach(() => {
  h.rows.clear();
  h.failing.clear();
  h.clock.now = 0;
  h.consumeEvaluationMock.mockReset().mockResolvedValue(FREE_VERDICT);
  h.consumeAiQuotaMock.mockReset().mockResolvedValue({ allowed: true, used: 1, limit: 300 });
  h.runAiProxyMock.mockReset().mockResolvedValue(providerOk());
  h.resolveCallerPlanMock.mockReset().mockResolvedValue('free');
  h.resolveCallerUnlimitedMock.mockReset().mockResolvedValue(false);
  h.refundEvaluationMock.mockReset().mockResolvedValue(undefined);
  h.refundAiQuotaUnitsMock.mockReset().mockResolvedValue(undefined);
});

describe('one charge per marking submit', () => {
  it('hands back the same answer when a retry arrives after the answer was lost, with no second charge', async () => {
    const first = makeRes();
    await handler(post(submit(K1)), first);
    const retry = makeRes();
    await handler(post(submit(K1)), retry);

    expect(first.statusCode).toBe(200);
    expect(retry.statusCode).toBe(200);
    expect(markingTextFrom(retry.body)).toBe(markingTextFrom(first.body));
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(1);
    expect(h.consumeAiQuotaMock).toHaveBeenCalledTimes(1);
    expect(h.runAiProxyMock).toHaveBeenCalledTimes(1);
    expect(h.refundEvaluationMock).not.toHaveBeenCalled();
  });

  it('makes a concurrent duplicate wait for the first attempt, charging nothing', async () => {
    let finish!: () => void;
    h.runAiProxyMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(providerOk());
        })
    );
    const first = makeRes();
    const running = handler(post(submit(K1)), first);
    await vi.waitFor(() => expect(h.runAiProxyMock).toHaveBeenCalledTimes(1));

    const duplicate = makeRes();
    await handler(post(submit(K1)), duplicate);
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.body).toMatchObject({ code: 'marking_in_progress' });
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(1);
    expect(h.runAiProxyMock).toHaveBeenCalledTimes(1);

    finish();
    await running;
    expect(first.statusCode).toBe(200);

    const afterwards = makeRes();
    await handler(post(submit(K1)), afterwards);
    expect(afterwards.statusCode).toBe(200);
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(1);
  });

  it('charges a deliberate second submit, which has its own id', async () => {
    const first = makeRes();
    await handler(post(submit(K1)), first);
    const second = makeRes();
    await handler(post(submit(K2)), second);

    expect(second.statusCode).toBe(200);
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(2);
    expect(h.runAiProxyMock).toHaveBeenCalledTimes(2);
  });

  it('gives back a failed marking, so the retry is charged once in total', async () => {
    h.runAiProxyMock.mockResolvedValueOnce({ status: 503, body: { error: 'high demand' } });
    const failed = makeRes();
    await handler(post(submit(K1)), failed);
    expect(failed.statusCode).toBe(503);
    expect(h.refundEvaluationMock).toHaveBeenCalledTimes(1);

    const retry = makeRes();
    await handler(post(submit(K1)), retry);
    expect(retry.statusCode).toBe(200);

    // Two charges taken, one given back: a single evaluation for the one answer.
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(2);
    expect(h.refundEvaluationMock).toHaveBeenCalledTimes(1);
    expect(h.runAiProxyMock).toHaveBeenCalledTimes(2);
  });

  it('does not charge again a submit whose first attempt died after it was charged', async () => {
    h.runAiProxyMock.mockRejectedValueOnce(new Error('function stopped'));
    await expect(handler(post(submit(K1)), makeRes())).rejects.toThrow('function stopped');
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(1);

    // Its lease runs out, and the retry takes the claim over.
    h.clock.now += 151_000;
    const retry = makeRes();
    await handler(post(submit(K1)), retry);

    expect(retry.statusCode).toBe(200);
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(1);
    expect(h.consumeAiQuotaMock).toHaveBeenCalledTimes(1);
    expect(h.runAiProxyMock).toHaveBeenCalledTimes(2);
  });

  it('re-applies the caller’s current plan to a replayed answer', async () => {
    h.resolveCallerPlanMock.mockResolvedValue('plus');
    h.consumeEvaluationMock.mockResolvedValue({
      allowed: true,
      used: 0,
      limit: -1,
      unlimited: true,
    });
    const paid = makeRes();
    await handler(post(submit(K1)), paid);
    expect(markingTextFrom(paid.body)).toContain('Secret paid detail.');

    // The same account is now on the free tier when it asks again.
    h.resolveCallerPlanMock.mockResolvedValue('free');
    h.resolveCallerUnlimitedMock.mockResolvedValue(false);
    const replay = makeRes();
    await handler(post(submit(K1)), replay);

    expect(replay.statusCode).toBe(200);
    expect(markingTextFrom(replay.body)).not.toContain('Secret paid detail.');
    expect(markingTextFrom(replay.body)).not.toContain('A band 6 rewrite');
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(1);
    expect(h.runAiProxyMock).toHaveBeenCalledTimes(1);
  });

  it('releases the claim of a refused marking, so the same submit can go ahead later', async () => {
    h.consumeEvaluationMock.mockResolvedValueOnce({
      allowed: false,
      used: 5,
      limit: 5,
      unlimited: false,
    });
    const refused = makeRes();
    await handler(post(submit(K1)), refused);
    expect(refused.statusCode).toBe(402);
    expect(h.rows.size).toBe(0);

    const later = makeRes();
    await handler(post(submit(K1)), later);
    expect(later.statusCode).toBe(200);
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(2);
    expect(h.runAiProxyMock).toHaveBeenCalledTimes(1);
  });

  it('releases the claim when the quota cannot be read, so a retry is not told to wait', async () => {
    // Left held, the claim answered every retry of this submit 409 "still being marked"
    // for the length of its lease, when nothing was being marked.
    h.consumeAiQuotaMock.mockResolvedValueOnce({
      allowed: false,
      used: 0,
      limit: 0,
      scope: 'user',
      outage: true,
    });
    const refused = makeRes();
    await handler(post(submit(K1)), refused);
    expect(refused.statusCode).toBe(503);
    expect(refused.body).toMatchObject({ code: 'quota_unavailable' });
    expect(h.refundEvaluationMock).toHaveBeenCalledTimes(1);
    expect(h.rows.size).toBe(0);

    const retry = makeRes();
    await handler(post(submit(K1)), retry);
    expect(retry.statusCode).toBe(200);
  });

  it('keeps a completed answer for an hour only', async () => {
    await handler(post(submit(K1)), makeRes());
    h.clock.now += 60 * 60 * 1000 + 1;
    const late = makeRes();
    await handler(post(submit(K1)), late);

    expect(late.statusCode).toBe(200);
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(2);
  });

  it('charges a request with no submit id exactly as before, and stores nothing', async () => {
    await handler(post(submit(undefined)), makeRes());
    await handler(post(submit(undefined)), makeRes());

    expect(h.rows.size).toBe(0);
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(2);
  });

  it('treats a malformed submit id as no id', async () => {
    await handler(post(submit('not-a-uuid')), makeRes());
    expect(h.rows.size).toBe(0);
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(1);
  });

  it('goes ahead without a claim when the claim cannot be read, as it always has', async () => {
    h.failing.add('claim_marking_submission');
    const res = makeRes();
    await handler(post(submit(K1)), res);

    expect(res.statusCode).toBe(200);
    expect(h.consumeEvaluationMock).toHaveBeenCalledTimes(1);
    expect(h.runAiProxyMock).toHaveBeenCalledTimes(1);
  });
});
