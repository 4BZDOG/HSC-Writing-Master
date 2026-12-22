import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// vi.mock factories are hoisted above const declarations, so the mock fns
// they capture must be hoisted too.
const { rpcMock, verifyMock, consumeMock, refundUnitsMock, recordMock, runAiProxyMock } =
  vi.hoisted(() => ({
    rpcMock: vi.fn(),
    verifyMock: vi.fn(),
    consumeMock: vi.fn(),
    refundUnitsMock: vi.fn(),
    recordMock: vi.fn(),
    runAiProxyMock: vi.fn(),
  }));

// Mock the Supabase SDK so the quota RPC can be exercised without network.
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ rpc: rpcMock, auth: { getUser: vi.fn() } }),
}));
vi.mock('../../api/_lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/_lib/auth')>();
  return { ...actual, verifyRequestAuth: verifyMock };
});
vi.mock('../../api/_lib/quota', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/_lib/quota')>();
  return {
    ...actual,
    consumeAiQuota: consumeMock,
    refundAiQuotaUnits: refundUnitsMock,
    recordAiModelUsage: recordMock,
    resolveCallerIsStaff: async () => false,
    // A paid plan, so the handwriting feature gate lets the call through.
    resolveCallerPlan: async () => 'plus',
  };
});
vi.mock('../../api/_lib/providers', () => ({ runAiProxy: runAiProxyMock }));

import { consumeAiQuota } from '../../api/_lib/quota';
import handler from '../../api/gemini';

const ORIGINAL_ENV = { ...process.env };

// consumeAiQuota/recordAiModelUsage are mocked at module level for the handler
// tests; grab the real implementations for the unit tests below.
const realQuota =
  await vi.importActual<typeof import('../../api/_lib/quota')>('../../api/_lib/quota');
const realConsume = realQuota.consumeAiQuota;
const realRecord = realQuota.recordAiModelUsage;
const realRefund = realQuota.refundEvaluation;
const realRefundUnits = realQuota.refundAiQuotaUnits;

describe('consumeAiQuota (proxy quota module)', () => {
  beforeEach(() => {
    rpcMock.mockReset();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('is disabled (returns null) when the server has no Supabase configured', async () => {
    const verdict = await realConsume('token');
    expect(verdict).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  describe('when Supabase IS configured', () => {
    beforeEach(() => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key';
    });

    it('returns the RPC verdict verbatim', async () => {
      rpcMock.mockResolvedValue({ data: { allowed: false, used: 60, limit: 60 }, error: null });
      const verdict = await realConsume('token');
      expect(rpcMock).toHaveBeenCalledWith('consume_ai_quota');
      expect(verdict).toEqual({ allowed: false, used: 60, limit: 60 });
    });

    it('fails OPEN when the RPC is missing (schema not migrated yet)', async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: { message: 'function consume_ai_quota() does not exist' },
      });
      expect(await realConsume('token')).toBeNull();
    });

    it('fails OPEN on a malformed response', async () => {
      rpcMock.mockResolvedValue({ data: { nonsense: true }, error: null });
      expect(await realConsume('token')).toBeNull();
    });

    it('fails OPEN when the client throws', async () => {
      rpcMock.mockRejectedValue(new Error('network down'));
      expect(await realConsume('token')).toBeNull();
    });
  });
});

describe('recordAiModelUsage (proxy model-tally module)', () => {
  beforeEach(() => {
    rpcMock.mockReset();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('no-ops (no RPC) when Supabase is unconfigured', async () => {
    await realRecord('token', 'gemini-3.1-pro-preview');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  describe('when Supabase IS configured', () => {
    beforeEach(() => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key';
    });

    it('calls record_ai_model_usage with the model tag', async () => {
      rpcMock.mockResolvedValue({ error: null });
      await realRecord('token', 'claude-sonnet-4-6');
      expect(rpcMock).toHaveBeenCalledWith('record_ai_model_usage', {
        p_model: 'claude-sonnet-4-6',
      });
    });

    it('skips the RPC entirely for an empty model tag', async () => {
      await realRecord('token', '');
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it('swallows an RPC error (reporting is best-effort)', async () => {
      rpcMock.mockResolvedValue({ error: { message: 'function does not exist' } });
      await expect(realRecord('token', 'gemini-3.1-pro-preview')).resolves.toBeUndefined();
    });

    it('swallows a thrown client error', async () => {
      rpcMock.mockRejectedValue(new Error('network down'));
      await expect(realRecord('token', 'gemini-3.1-pro-preview')).resolves.toBeUndefined();
    });

    it('stops waiting on a hung write after 1500ms, so the request is not held', async () => {
      vi.useFakeTimers();
      try {
        rpcMock.mockReturnValue(new Promise(() => {}));
        let settled = false;
        const done = realRecord('token', 'claude-sonnet-4-6').then(() => {
          settled = true;
        });
        await vi.advanceTimersByTimeAsync(1499);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await done;
        expect(settled).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe('refundEvaluation (give back a spent free evaluation)', () => {
  // getSupabaseAdmin caches its service-role client in a module-level variable,
  // so a client built by an earlier test would leak into the "unconfigured"
  // cases. Each test therefore gets a fresh copy of the quota module (and with
  // it a fresh, empty cache). The mocked createClient and rpcMock are hoisted,
  // so they survive the registry reset.
  let refund: typeof realRefund;
  beforeEach(async () => {
    rpcMock.mockReset();
    vi.resetModules();
    refund = (await vi.importActual<typeof import('../../api/_lib/quota')>('../../api/_lib/quota'))
      .refundEvaluation;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
  });

  it('no-ops (no RPC) when Supabase is unconfigured', async () => {
    await refund('user-1');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('no-ops (no RPC) when only the anon key is set, never falling back to it', async () => {
    // The refund is service-role only; the anon key must not be a substitute.
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    await refund('user-1');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('no-ops (no RPC) when the URL is set but SUPABASE_SERVICE_ROLE_KEY is not', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    await refund('user-1');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  describe('when the service-role client IS configured', () => {
    beforeEach(() => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    });

    it('calls refund_evaluation with the user id as p_user', async () => {
      rpcMock.mockResolvedValue({ data: { refunded: true }, error: null });
      await refund('user-1');
      expect(rpcMock).toHaveBeenCalledTimes(1);
      expect(rpcMock).toHaveBeenCalledWith('refund_evaluation', { p_user: 'user-1' });
    });

    it('swallows an RPC error (best-effort, never throws)', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      rpcMock.mockResolvedValue({ error: { message: 'function does not exist' } });
      await expect(refund('user-1')).resolves.toBeUndefined();
    });

    it('swallows a thrown client error', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      rpcMock.mockRejectedValue(new Error('network down'));
      await expect(refund('user-1')).resolves.toBeUndefined();
    });

    it('stops waiting on a hung refund after 5000ms, so the request is not held', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      rpcMock.mockReturnValue(new Promise(() => {}));
      let settled = false;
      const done = refund('user-1').then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(4999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(settled).toBe(true);
    });
  });
});

describe('consumeAiQuota with units (weighted AI spend)', () => {
  beforeEach(() => {
    rpcMock.mockReset();
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('one unit calls the one-unit RPC with no arguments, exactly as before', async () => {
    rpcMock.mockResolvedValue({ data: { allowed: true, used: 4, limit: 30 }, error: null });
    const verdict = await realConsume('token', 1);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith('consume_ai_quota');
    expect(verdict).toEqual({ allowed: true, used: 4, limit: 30 });
  });

  it('several units call consume_ai_quota_units with the unit count', async () => {
    rpcMock.mockResolvedValue({
      data: { allowed: true, used: 7, limit: 30, scope: 'user', units: 3 },
      error: null,
    });
    const verdict = await realConsume('token', 3);
    expect(rpcMock).toHaveBeenCalledWith('consume_ai_quota_units', { p_units: 3 });
    expect(verdict).toMatchObject({ allowed: true, used: 7, units: 3 });
  });

  it('a refused multi-unit call is returned as refused, not retried on the one-unit RPC', async () => {
    rpcMock.mockResolvedValue({
      data: { allowed: false, used: 28, limit: 30, scope: 'user', units: 5 },
      error: null,
    });
    const verdict = await realConsume('token', 5);
    expect(verdict).toMatchObject({ allowed: false, used: 28, limit: 30 });
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to one unit when the units function is not in the database yet (42883)', async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: null,
        error: {
          code: '42883',
          message: 'function consume_ai_quota_units(integer) does not exist',
        },
      })
      .mockResolvedValueOnce({ data: { allowed: true, used: 2, limit: 30 }, error: null });
    const verdict = await realConsume('token', 4);
    expect(rpcMock).toHaveBeenNthCalledWith(1, 'consume_ai_quota_units', { p_units: 4 });
    expect(rpcMock).toHaveBeenNthCalledWith(2, 'consume_ai_quota');
    // No `units` on the verdict: the proxy must not refund more than one unit.
    expect(verdict).toEqual({ allowed: true, used: 2, limit: 30 });
  });

  it("falls back on PostgREST's missing-function code (PGRST202)", async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: null,
        error: {
          code: 'PGRST202',
          message:
            'Could not find the function public.consume_ai_quota_units(p_units) in the schema cache',
        },
      })
      .mockResolvedValueOnce({ data: { allowed: true, used: 1, limit: 30 }, error: null });
    expect(await realConsume('token', 2)).toEqual({ allowed: true, used: 1, limit: 30 });
    expect(rpcMock).toHaveBeenCalledWith('consume_ai_quota');
  });

  it('fails OPEN, without a fallback, on any other error from the units RPC', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'permission denied for function consume_ai_quota_units' },
    });
    expect(await realConsume('token', 3)).toBeNull();
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('does not treat its own validation message as a missing function', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: {
        code: 'P0001',
        message: 'consume_ai_quota_units: p_units must be between 1 and 50',
      },
    });
    expect(await realConsume('token', 3)).toBeNull();
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('is disabled (no RPC) when Supabase is not configured', async () => {
    delete process.env.SUPABASE_URL;
    expect(await realConsume('token', 3)).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe('refundAiQuotaUnits (give back a failed transcription)', () => {
  // Like refundEvaluation: the refund is service-role only, so it goes through the
  // admin client (getSupabaseAdmin caches its client, hence the fresh module copy).
  let refundUnits: typeof realRefundUnits;
  beforeEach(async () => {
    rpcMock.mockReset();
    vi.resetModules();
    refundUnits = (
      await vi.importActual<typeof import('../../api/_lib/quota')>('../../api/_lib/quota')
    ).refundAiQuotaUnits;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
  });

  it('no-ops (no RPC) when Supabase is unconfigured', async () => {
    await refundUnits('user-1', 3);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('no-ops (no RPC) when only the anon key is set, never falling back to it', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    await refundUnits('user-1', 3);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('no-ops for a refund of no units', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    await refundUnits('user-1', 0);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  describe('when the service-role client IS configured', () => {
    beforeEach(() => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    });

    it('calls refund_ai_quota_units with the user id and the units', async () => {
      rpcMock.mockResolvedValue({ data: { refunded: true, used: 2, units: 3 }, error: null });
      await refundUnits('user-1', 3);
      expect(rpcMock).toHaveBeenCalledTimes(1);
      expect(rpcMock).toHaveBeenCalledWith('refund_ai_quota_units', {
        p_user: 'user-1',
        p_units: 3,
      });
    });

    it('swallows an RPC error (best-effort, never throws)', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      rpcMock.mockResolvedValue({ error: { message: 'function does not exist' } });
      await expect(refundUnits('user-1', 3)).resolves.toBeUndefined();
    });

    it('swallows a thrown client error', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      rpcMock.mockRejectedValue(new Error('network down'));
      await expect(refundUnits('user-1', 3)).resolves.toBeUndefined();
    });

    it('stops waiting on a hung refund after 5000ms, so the request is not held', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      rpcMock.mockReturnValue(new Promise(() => {}));
      let settled = false;
      const done = refundUnits('user-1', 3).then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(4999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(settled).toBe(true);
    });
  });
});

describe('AI proxy handler quota gate', () => {
  const makeRes = () => {
    const res: { statusCode?: number; body?: unknown; status: any; json: any } = {
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(data: unknown) {
        this.body = data;
      },
    };
    return res;
  };

  const request = (auth = 'Bearer jwt-token') => ({
    method: 'POST',
    headers: { authorization: auth },
    body: { provider: 'gemini', model: 'gemini-3.1-pro-preview', contents: 'x' },
  });

  beforeEach(() => {
    verifyMock.mockReset();
    consumeMock.mockReset();
    recordMock.mockReset();
    recordMock.mockResolvedValue(undefined);
    runAiProxyMock.mockReset();
    runAiProxyMock.mockResolvedValue({ status: 200, body: { text: 'ok' } });
  });

  it('answers 503 (not a daily limit) when the quota cannot be read and the fallback allowance is used up', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue({
      allowed: false,
      used: 0,
      limit: 0,
      scope: 'user',
      outage: true,
    });

    const res = makeRes();
    await handler(request(), res as never);

    expect(res.statusCode).toBe(503);
    expect((res.body as { code: string }).code).toBe('quota_unavailable');
    expect((res.body as { error: string }).error).not.toMatch(/daily ai limit/i);
    expect(runAiProxyMock).not.toHaveBeenCalled();
  });

  it('rejects with 429 and a "Daily AI limit" message when the budget is spent', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue({ allowed: false, used: 60, limit: 60 });

    const res = makeRes();
    await handler(request(), res as never);

    expect(res.statusCode).toBe(429);
    const body = res.body as { error: string; quota: unknown };
    // services/aiCore.ts fast-fails on /daily ai limit/i — the wording is a
    // client/server contract, so pin it here.
    expect(body.error).toMatch(/daily ai limit/i);
    expect(body.error).toContain('60/60');
    expect(body.quota).toEqual({ allowed: false, used: 60, limit: 60 });
    expect(runAiProxyMock).not.toHaveBeenCalled();
    // A rejected call spent no unit, so nothing should be tallied for it.
    expect(recordMock).not.toHaveBeenCalled();
  });

  it('rejects with a school-pool wording when the shared budget is spent', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue({ allowed: false, used: 200, limit: 200, scope: 'school' });

    const res = makeRes();
    await handler(request(), res as never);

    expect(res.statusCode).toBe(429);
    const body = res.body as { error: string };
    // Still matches aiCore's /daily ai limit/i fast-fail, but names the school pool.
    expect(body.error).toMatch(/daily ai limit/i);
    expect(body.error).toMatch(/school/i);
    expect(body.error).toContain('200/200');
    expect(runAiProxyMock).not.toHaveBeenCalled();
  });

  it('forwards to the provider when the quota allows', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue({ allowed: true, used: 3, limit: 60 });

    const res = makeRes();
    await handler(request(), res as never);

    expect(consumeMock).toHaveBeenCalledWith('jwt-token', 1);
    expect(runAiProxyMock).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
  });

  it('echoes the caller usage as __quota on a successful response', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue({ allowed: true, used: 48, limit: 60 });

    const res = makeRes();
    await handler(request(), res as never);

    const body = res.body as { text: string; __quota?: { used: number; limit: number } };
    expect(body.text).toBe('ok');
    expect(body.__quota).toEqual({ used: 48, limit: 60 });
  });

  it('does not attach __quota when quotas are unenforceable (verdict null)', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue(null);

    const res = makeRes();
    await handler(request(), res as never);

    expect(res.body).toEqual({ text: 'ok' });
  });

  it('records the request model for the usage breakdown when allowed', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue({ allowed: true, used: 3, limit: 60 });

    const res = makeRes();
    await handler(request(), res as never);

    expect(recordMock).toHaveBeenCalledWith('jwt-token', 'gemini-3.1-pro-preview');
  });

  it('still records the model when quotas are unenforceable (verdict null)', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue(null);

    const res = makeRes();
    await handler(request(), res as never);

    expect(recordMock).toHaveBeenCalledWith('jwt-token', 'gemini-3.1-pro-preview');
    expect(res.statusCode).toBe(200);
  });

  it('forwards a student-sized call with its output ceiling set', async () => {
    // Gemini's own default output limit runs to tens of thousands of tokens.
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue({ allowed: true, used: 3, limit: 60 });

    const res = makeRes();
    await handler(request(), res as never);

    const forwarded = runAiProxyMock.mock.calls[0][0] as { config: { maxOutputTokens: number } };
    expect(forwarded.config.maxOutputTokens).toBe(16_384);
  });

  it('refuses a request that carries no model tag, before spending or recording anything', async () => {
    // The request guard (api/_lib/requestGuard.ts): a provider fills a missing
    // model with its own default, which is not a cost the app chose.
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue({ allowed: true, used: 3, limit: 60 });

    const res = makeRes();
    await handler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer jwt-token' },
        body: { provider: 'gemini' },
      },
      res as never
    );

    expect(res.statusCode).toBe(400);
    expect(runAiProxyMock).not.toHaveBeenCalled();
    expect(consumeMock).not.toHaveBeenCalled();
    expect(recordMock).not.toHaveBeenCalled();
  });

  it('forwards when quotas are unenforceable (fail-open verdict null)', async () => {
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockResolvedValue(null);

    const res = makeRes();
    await handler(request(), res as never);

    expect(runAiProxyMock).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
  });

  it('skips the quota gate entirely for anonymous mode (auth disabled)', async () => {
    verifyMock.mockResolvedValue({ ok: true }); // no userId: Supabase not configured
    const res = makeRes();
    await handler(request(''), res as never);

    expect(consumeMock).not.toHaveBeenCalled();
    expect(recordMock).not.toHaveBeenCalled();
    expect(runAiProxyMock).toHaveBeenCalledTimes(1);
  });

  it('never reaches the quota gate when auth rejects', async () => {
    verifyMock.mockResolvedValue({ ok: false, status: 401, error: 'Invalid or expired session.' });
    const res = makeRes();
    await handler(request(), res as never);

    expect(res.statusCode).toBe(401);
    expect(consumeMock).not.toHaveBeenCalled();
    expect(recordMock).not.toHaveBeenCalled();
    expect(runAiProxyMock).not.toHaveBeenCalled();
  });
});

describe('AI proxy handler: weighted units for a handwritten answer', () => {
  const makeRes = () => {
    const res: { statusCode?: number; body?: unknown; status: any; json: any } = {
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(data: unknown) {
        this.body = data;
      },
    };
    return res;
  };

  // A PDF of `pages` page objects, base64 (see api/_lib/handwriting.ts).
  const pdfOfPages = (pages: number): string =>
    Buffer.from(
      `%PDF-1.4\n` +
        Array.from({ length: pages }, (_, i) => `${i + 3} 0 obj << /Type /Page >> endobj\n`).join(
          ''
        ),
      'latin1'
    ).toString('base64');

  const transcription = (parts: unknown[]) => ({
    method: 'POST',
    headers: { authorization: 'Bearer jwt-token' },
    body: {
      provider: 'gemini',
      model: 'gemini-3-flash-preview',
      __feature: 'handwritingUpload',
      contents: { parts: [{ text: 'Transcribe.' }, ...parts] },
      config: { responseMimeType: 'application/json', maxOutputTokens: 8192 },
    },
  });
  const photo = { inlineData: { mimeType: 'image/jpeg', data: 'aGVsbG8=' } };
  const pdf = (pages: number) => ({
    inlineData: { mimeType: 'application/pdf', data: pdfOfPages(pages) },
  });

  beforeEach(() => {
    verifyMock.mockReset();
    verifyMock.mockResolvedValue({ ok: true, userId: 'user-1' });
    consumeMock.mockReset();
    refundUnitsMock.mockReset();
    recordMock.mockReset();
    recordMock.mockResolvedValue(undefined);
    runAiProxyMock.mockReset();
    runAiProxyMock.mockResolvedValue({ status: 200, body: { text: 'ok' } });
  });

  it('charges one unit plus one per page: a photo and a three-page PDF is five units', async () => {
    consumeMock.mockResolvedValue({ allowed: true, used: 5, limit: 150, units: 5 });
    const res = makeRes();
    await handler(transcription([photo, pdf(3)]), res as never);

    expect(consumeMock).toHaveBeenCalledWith('jwt-token', 5);
    expect(res.statusCode).toBe(200);
  });

  it('charges one unit for a call that is not a transcription', async () => {
    consumeMock.mockResolvedValue({ allowed: true, used: 1, limit: 30 });
    const res = makeRes();
    await handler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer jwt-token' },
        body: { provider: 'gemini', model: 'gemini-3.1-pro-preview', contents: 'x' },
      },
      res as never
    );
    expect(consumeMock).toHaveBeenCalledWith('jwt-token', 1);
  });

  it('echoes the units spent in __quota, when more than one', async () => {
    consumeMock.mockResolvedValue({ allowed: true, used: 9, limit: 150, units: 5 });
    const res = makeRes();
    await handler(transcription([photo, pdf(3)]), res as never);

    const body = res.body as { __quota: { used: number; limit: number; units?: number } };
    expect(body.__quota).toEqual({ used: 9, limit: 150, units: 5 });
  });

  it('leaves the units out of __quota for a single-unit call', async () => {
    consumeMock.mockResolvedValue({ allowed: true, used: 9, limit: 150 });
    const res = makeRes();
    await handler(transcription([photo]), res as never);
    expect(res.body).toMatchObject({ __quota: { used: 9, limit: 150 } });
    expect((res.body as { __quota: object }).__quota).not.toHaveProperty('units');
  });

  it('refuses a transcription the allowance cannot cover, before the provider is called', async () => {
    consumeMock.mockResolvedValue({ allowed: false, used: 28, limit: 30, scope: 'user' });
    const res = makeRes();
    await handler(transcription([photo, pdf(3)]), res as never);

    expect(res.statusCode).toBe(429);
    expect(runAiProxyMock).not.toHaveBeenCalled();
    expect(refundUnitsMock).not.toHaveBeenCalled();
  });

  it('refunds the units when the provider fails, and nothing else', async () => {
    consumeMock.mockResolvedValue({ allowed: true, used: 5, limit: 150, units: 5 });
    runAiProxyMock.mockResolvedValue({ status: 500, body: { error: 'boom' } });
    const res = makeRes();
    await handler(transcription([photo, pdf(3)]), res as never);

    expect(refundUnitsMock).toHaveBeenCalledTimes(1);
    expect(refundUnitsMock).toHaveBeenCalledWith('user-1', 5);
  });

  it('does not refund a successful transcription', async () => {
    consumeMock.mockResolvedValue({ allowed: true, used: 5, limit: 150, units: 5 });
    const res = makeRes();
    await handler(transcription([photo, pdf(3)]), res as never);
    expect(refundUnitsMock).not.toHaveBeenCalled();
  });

  it('does not refund a one-unit call when the provider fails, as before', async () => {
    consumeMock.mockResolvedValue({ allowed: true, used: 3, limit: 30 });
    runAiProxyMock.mockResolvedValue({ status: 500, body: { error: 'boom' } });
    const res = makeRes();
    await handler(transcription([photo]), res as never);
    expect(refundUnitsMock).not.toHaveBeenCalled();
  });

  it('does not refund units the database never spent (the one-unit fallback)', async () => {
    // The units function is not applied yet: the verdict carries no `units`, so
    // one unit was spent and a refund of five would give back four others.
    consumeMock.mockResolvedValue({ allowed: true, used: 3, limit: 30 });
    runAiProxyMock.mockResolvedValue({ status: 502, body: { error: 'upstream' } });
    const res = makeRes();
    await handler(transcription([photo, pdf(3)]), res as never);
    expect(refundUnitsMock).not.toHaveBeenCalled();
  });
});

// Keep the import "used" so the module-level mock stays active for the
// handler tests above.
void consumeAiQuota;
