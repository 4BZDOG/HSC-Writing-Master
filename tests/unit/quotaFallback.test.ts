import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * What an AI call may do while its quota cannot be read (api/_lib/quota.ts). A missing
 * schema stays unmetered; a fault gets a small allowance, per user and per instance,
 * then a refusal with `outage` set, rather than no limit at all.
 */

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ rpc: rpcMock, auth: { getUser: vi.fn() } }),
}));

import {
  admitFallbackCall,
  consumeAiQuota,
  FALLBACK_INSTANCE_CALLS,
  FALLBACK_USER_CALLS,
  FALLBACK_USER_WINDOW_MS,
  resetFallbackAllowance,
} from '../../api/_lib/quota';

const ORIGINAL_ENV = { ...process.env };

/** A token shaped like a Supabase access token, carrying the given `sub` claim. */
const tokenFor = (sub: string, extra = ''): string => {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp: 9999999999 })}.sig${extra}`;
};

beforeEach(() => {
  rpcMock.mockReset();
  resetFallbackAllowance();
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-key';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe('admitFallbackCall', () => {
  it('admits a user up to the per-user allowance in a window, then refuses', () => {
    const now = 1_000_000;
    for (let i = 0; i < FALLBACK_USER_CALLS; i++) {
      expect(admitFallbackCall('user-a', now + i)).toBe(true);
    }
    expect(admitFallbackCall('user-a', now + FALLBACK_USER_CALLS)).toBe(false);
  });

  it('keeps one user’s allowance separate from another’s', () => {
    const now = 1_000_000;
    for (let i = 0; i < FALLBACK_USER_CALLS; i++) admitFallbackCall('user-a', now);
    expect(admitFallbackCall('user-a', now)).toBe(false);
    expect(admitFallbackCall('user-b', now)).toBe(true);
  });

  it('gives the allowance back as the window slides past the old calls', () => {
    const now = 1_000_000;
    for (let i = 0; i < FALLBACK_USER_CALLS; i++) admitFallbackCall('user-a', now);
    expect(admitFallbackCall('user-a', now + FALLBACK_USER_WINDOW_MS)).toBe(true);
  });

  it('caps the whole instance per minute, however many users are waiting', () => {
    const now = 1_000_000;
    let admitted = 0;
    for (let i = 0; i < FALLBACK_INSTANCE_CALLS + 20; i++) {
      if (admitFallbackCall(`user-${i}`, now)) admitted++;
    }
    expect(admitted).toBe(FALLBACK_INSTANCE_CALLS);
  });
});

describe('consumeAiQuota while the quota cannot be read', () => {
  it('admits the first calls, then refuses with outage set, when the RPC times out', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'canceling statement due to timeout' },
    });
    const token = tokenFor('student-1');

    for (let i = 0; i < FALLBACK_USER_CALLS; i++) {
      expect(await consumeAiQuota(token)).toBeNull();
    }
    const refused = await consumeAiQuota(token);
    expect(refused).toMatchObject({ allowed: false, outage: true });
  });

  it('shares one allowance across a user’s tokens, keyed on the sub claim', async () => {
    rpcMock.mockRejectedValue(new Error('network down'));
    for (let i = 0; i < FALLBACK_USER_CALLS; i++) {
      await consumeAiQuota(tokenFor('student-2', `.${i}`));
    }
    const refused = await consumeAiQuota(tokenFor('student-2', '.fresh-token'));
    expect(refused).toMatchObject({ allowed: false, outage: true });
  });

  it('caps a malformed reply the same way', async () => {
    rpcMock.mockResolvedValue({ data: { nonsense: true }, error: null });
    const token = tokenFor('student-3');
    for (let i = 0; i < FALLBACK_USER_CALLS; i++) {
      expect(await consumeAiQuota(token)).toBeNull();
    }
    expect(await consumeAiQuota(token)).toMatchObject({ outage: true });
  });

  it('stays unmetered, with no cap, while the function is missing from the database', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    });
    const token = tokenFor('student-4');
    for (let i = 0; i < FALLBACK_USER_CALLS + 5; i++) {
      expect(await consumeAiQuota(token)).toBeNull();
    }
  });

  it('is unchanged when Supabase is not configured at all', async () => {
    delete process.env.SUPABASE_URL;
    expect(await consumeAiQuota(tokenFor('student-5'))).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('returns a normal verdict untouched when the RPC answers', async () => {
    rpcMock.mockResolvedValue({ data: { allowed: true, used: 3, limit: 50 }, error: null });
    expect(await consumeAiQuota(tokenFor('student-6'))).toEqual({
      allowed: true,
      used: 3,
      limit: 50,
    });
  });
});
