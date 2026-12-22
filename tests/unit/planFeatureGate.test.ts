import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Paid features have to be refused by the SERVER, not just greyed out in the
 * UI. Answer upgrades and the AI content studio were gated in components only,
 * which meant they were gated for everyone who had not opened devtools: the
 * button was locked, `/api/gemini` was not.
 *
 * api/gemini.ts now reads the request's `__feature` tag, asks Postgres which
 * plan the caller actually holds (caller_plan(), schema §17) and answers 402
 * when the plan doesn't cover it.
 */

const consumeEvaluationMock = vi.fn();
const consumeAiQuotaMock = vi.fn();
const resolveCallerPlanMock = vi.fn();
const resolveCallerUnlimitedMock = vi.fn();
const runAiProxyMock = vi.fn();

vi.mock('../../api/_lib/quota', () => ({
  consumeEvaluation: (...args: unknown[]) => consumeEvaluationMock(...args),
  consumeAiQuota: (...args: unknown[]) => consumeAiQuotaMock(...args),
  resolveCallerPlan: (...args: unknown[]) => resolveCallerPlanMock(...args),
  resolveCallerUnlimited: (...args: unknown[]) => resolveCallerUnlimitedMock(...args),
  recordAiModelUsage: async () => undefined,
  // The request guard asks this only for an oversized call or an uncapped Gemini
  // one; these tests are about the gates, so the caller is a student.
  resolveCallerIsStaff: async () => false,
  isQuotaEnabled: () => true,
}));

vi.mock('../../api/_lib/auth', () => ({
  verifyRequestAuth: async () => ({ ok: true, userId: 'user-1' }),
  extractBearerToken: () => 'token',
}));

vi.mock('../../api/_lib/providers', () => ({
  runAiProxy: (...args: unknown[]) => runAiProxyMock(...args),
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

const call = (feature: string) => ({
  provider: 'gemini',
  model: 'gemini-3-flash-preview',
  __feature: feature,
});

beforeEach(() => {
  consumeEvaluationMock.mockReset();
  consumeAiQuotaMock.mockReset();
  resolveCallerPlanMock.mockReset();
  resolveCallerUnlimitedMock.mockReset();
  resolveCallerUnlimitedMock.mockResolvedValue(null);
  runAiProxyMock.mockReset();
  consumeAiQuotaMock.mockResolvedValue({ allowed: true, used: 1, limit: 300 });
  runAiProxyMock.mockResolvedValue({ status: 200, body: { text: 'ok' } });
});

describe('api/gemini paid-feature gate', () => {
  it('refuses an answer upgrade on the free plan, before spending anything', async () => {
    resolveCallerPlanMock.mockResolvedValue('free');
    const res = makeRes();
    await handler(post(call('answerUpgrades')), res);

    expect(res.statusCode).toBe(402);
    expect(res.body).toMatchObject({
      upgradeRequired: true,
      feature: 'answerUpgrades',
      requiredPlan: 'plus',
    });
    // Refused before the AI budget and before the provider — a paywall must
    // not cost the caller a call they never received.
    expect(consumeAiQuotaMock).not.toHaveBeenCalled();
    expect(runAiProxyMock).not.toHaveBeenCalled();
  });

  it('serves the same call once the caller holds Plus', async () => {
    resolveCallerPlanMock.mockResolvedValue('plus');
    const res = makeRes();
    await handler(post(call('answerUpgrades')), res);

    expect(res.statusCode).toBe(200);
    expect(runAiProxyMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the content studio to the plan that includes it', async () => {
    // The studio is a Plus feature, which is what makes the teacher staff perk
    // reach it: a teacher resolves to Plus and can author without buying a
    // school licence. A free account is still refused.
    resolveCallerPlanMock.mockResolvedValue('free');
    const res = makeRes();
    await handler(post(call('aiContentStudio')), res);

    expect(res.statusCode).toBe(402);
    expect(res.body).toMatchObject({ feature: 'aiContentStudio', requiredPlan: 'plus' });

    for (const plan of ['plus', 'school'] as const) {
      resolveCallerPlanMock.mockResolvedValue(plan);
      const ok = makeRes();
      await handler(post(call('aiContentStudio')), ok);
      expect(ok.statusCode, `${plan} should reach the studio`).toBe(200);
    }
  });

  it('does not gate the prompt-enrichment helper', async () => {
    // It runs by itself on any question a student opens, so it is not a paid
    // feature and not a marking run (api/_lib/markingRun.ts).
    resolveCallerPlanMock.mockResolvedValue('free');
    const res = makeRes();
    await handler(
      post({ provider: 'gemini', model: 'gemini-3-flash-preview', __feature: 'promptEnrichment' }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(resolveCallerPlanMock).not.toHaveBeenCalled();
  });

  it('leaves the evaluation meter to its own gate', async () => {
    // `evaluation` is metered by count, not by plan. If the plan gate claimed
    // it too, a free user would be refused their first free evaluation.
    //
    // The plan IS resolved for a marking call — the rewritten answer inside the
    // result is the `answerUpgrades` feature and has to be withheld from a plan
    // that does not include it — but resolving it must never refuse the call.
    resolveCallerPlanMock.mockResolvedValue('free');
    consumeEvaluationMock.mockResolvedValue({
      allowed: true,
      used: 1,
      limit: 5,
      unlimited: false,
    });
    const res = makeRes();
    await handler(post(call('evaluation')), res);

    expect(res.statusCode).toBe(200);
  });

  it('stops gating entirely when monetisation is switched off', async () => {
    // The pilot switch. If this leaks, a school running an unpaywalled trial
    // gets 402s on features it was promised.
    resolveCallerPlanMock.mockResolvedValue('free');
    process.env.MONETISATION_ENABLED = 'false';
    try {
      const res = makeRes();
      await handler(post(call('aiContentStudio')), res);
      expect(res.statusCode).toBe(200);
      expect(resolveCallerPlanMock).not.toHaveBeenCalled();
    } finally {
      delete process.env.MONETISATION_ENABLED;
    }
  });

  it('refuses a free caller when the plan lookup fails but the back-up check answers', async () => {
    resolveCallerPlanMock.mockResolvedValue(null);
    resolveCallerUnlimitedMock.mockResolvedValue(false);
    const res = makeRes();
    await handler(post(call('answerUpgrades')), res);

    expect(res.statusCode).toBe(402);
    expect(runAiProxyMock).not.toHaveBeenCalled();
    expect(consumeAiQuotaMock).not.toHaveBeenCalled();
  });

  it('keeps a paying caller served when the plan lookup fails', async () => {
    resolveCallerPlanMock.mockResolvedValue(null);
    resolveCallerUnlimitedMock.mockResolvedValue(true);
    const res = makeRes();
    await handler(post(call('answerUpgrades')), res);

    expect(res.statusCode).toBe(200);
    expect(runAiProxyMock).toHaveBeenCalledTimes(1);
  });

  it('fails open only when both the plan and the back-up check fail', async () => {
    // A billing lookup that breaks must never take the product down with it:
    // an unmigrated database or a transient Supabase failure returns null.
    resolveCallerPlanMock.mockResolvedValue(null);
    resolveCallerUnlimitedMock.mockResolvedValue(null);
    const res = makeRes();
    await handler(post(call('aiContentStudio')), res);

    expect(res.statusCode).toBe(200);
    expect(runAiProxyMock).toHaveBeenCalledTimes(1);
  });
});
