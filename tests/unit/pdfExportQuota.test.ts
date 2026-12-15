import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { User } from '../../types';

/**
 * The monthly PDF allowance (schema.sql §35). The browser builds every PDF, so it
 * asks `consume_pdf_export()` first and builds nothing on a refusal. These tests pin
 * the client half: what a refusal does for each plan, and that a missing or failing
 * server lets the PDF through rather than taking it away.
 */

let currentUsername: string | null = 'alice';
const rpcMock = vi.fn();
let hasSupabase = true;

vi.mock('../../services/authService', () => ({
  authService: {
    getCurrentUser: () =>
      currentUsername
        ? ({ username: currentUsername, role: 'student', preferences: {} } as unknown as User)
        : null,
  },
}));

vi.mock('../../services/supabaseClient', () => ({
  getSupabase: async () => (hasSupabase ? { rpc: rpcMock } : null),
}));

import {
  consumePdfExport,
  pdfExportLimits,
  pdfQuotaMessage,
  reservePdfExport,
} from '../../services/pdfExportQuota';
import { PDF_EXPORT_MONTHLY_LIMITS } from '../../services/planLimits';
import { UPGRADE_REQUEST_EVENT } from '../../services/entitlements';

const LIMITS = { free: 3, plus: 30, school: 100 };

/** A server answer as `consume_pdf_export()` returns it. */
const answer = (over: Record<string, unknown>) => ({
  allowed: true,
  used: 1,
  limit: 3,
  unlimited: false,
  plan: 'free',
  limits: LIMITS,
  ...over,
});

let upgradeEvents: Array<{ feature?: string; reason?: string }> = [];
const recordUpgrade = (e: Event) => {
  upgradeEvents.push((e as CustomEvent).detail);
};

beforeEach(() => {
  rpcMock.mockReset();
  currentUsername = 'alice';
  hasSupabase = true;
  upgradeEvents = [];
  window.addEventListener(UPGRADE_REQUEST_EVENT, recordUpgrade);
  vi.stubEnv('VITE_MONETISATION_ENABLED', 'true');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  window.removeEventListener(UPGRADE_REQUEST_EVENT, recordUpgrade);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('consumePdfExport', () => {
  it('spends one PDF through the server and returns its answer', async () => {
    rpcMock.mockResolvedValue({ data: answer({ used: 2 }), error: null });

    const result = await consumePdfExport();

    expect(rpcMock).toHaveBeenCalledWith('consume_pdf_export');
    expect(result).toMatchObject({ allowed: true, used: 2, limit: 3, plan: 'free' });
  });

  it('adopts the allowances the server holds, so the copy quotes the live numbers', async () => {
    rpcMock.mockResolvedValue({
      data: answer({ limits: { free: 5, plus: 60, school: 200 } }),
      error: null,
    });

    await consumePdfExport();

    expect(pdfExportLimits()).toEqual({ free: 5, plus: 60, school: 200 });
  });

  it('reports a refusal as a refusal', async () => {
    rpcMock.mockResolvedValue({ data: answer({ allowed: false, used: 3 }), error: null });

    const result = await consumePdfExport();

    expect(result.allowed).toBe(false);
    expect(result.used).toBe(3);
  });

  it('allows the PDF when no Supabase is configured (local mode)', async () => {
    hasSupabase = false;

    const result = await consumePdfExport();

    expect(result.allowed).toBe(true);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('allows the PDF when the database predates the allowance (fail open)', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'function does not exist' } });

    const result = await consumePdfExport();

    expect(result.allowed).toBe(true);
  });

  it('allows the PDF when the answer is not one the client can read', async () => {
    rpcMock.mockResolvedValue({ data: { allowed: 'maybe' }, error: null });

    const result = await consumePdfExport();

    expect(result.allowed).toBe(true);
  });

  it('spends nothing when monetisation is off for the deployment', async () => {
    vi.stubEnv('VITE_MONETISATION_ENABLED', 'false');

    const result = await consumePdfExport();

    expect(result.allowed).toBe(true);
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe('reservePdfExport', () => {
  it('lets the PDF be built when the allowance has room', async () => {
    rpcMock.mockResolvedValue({ data: answer({ used: 1 }), error: null });

    await expect(reservePdfExport()).resolves.toBe(true);
    expect(upgradeEvents).toEqual([]);
  });

  it('offers a free account the upgrade, quoting the reason, and builds nothing', async () => {
    rpcMock.mockResolvedValue({ data: answer({ allowed: false, used: 3 }), error: null });
    const onRefused = vi.fn();

    await expect(reservePdfExport(onRefused)).resolves.toBe(false);

    expect(upgradeEvents).toEqual([{ feature: 'pdfExport', reason: 'pdfQuota' }]);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it('tells a paid account when the count starts again, and does not offer an upgrade', async () => {
    rpcMock.mockResolvedValue({
      data: answer({ allowed: false, used: 30, limit: 30, plan: 'plus' }),
      error: null,
    });
    const onRefused = vi.fn();

    await expect(reservePdfExport(onRefused)).resolves.toBe(false);

    expect(upgradeEvents).toEqual([]);
    expect(onRefused).toHaveBeenCalledWith(expect.stringContaining('all 30 PDF exports'));
    expect(onRefused).toHaveBeenCalledWith(expect.stringContaining('starts again next month'));
  });

  it('does not ask a paid account to upgrade for a School allowance', async () => {
    rpcMock.mockResolvedValue({
      data: answer({ allowed: false, used: 100, limit: 100, plan: 'school' }),
      error: null,
    });

    await reservePdfExport(vi.fn());

    expect(upgradeEvents).toEqual([]);
  });
});

describe('pdfExportLimits defaults', () => {
  it('starts from the shipped allowances before the server has answered', async () => {
    // A fresh module, so an earlier test's server answer cannot be what is read here.
    vi.resetModules();
    const fresh = await import('../../services/pdfExportQuota');
    expect(fresh.pdfExportLimits()).toEqual(PDF_EXPORT_MONTHLY_LIMITS);
  });
});

describe('pdfQuotaMessage', () => {
  it('names the plan and its allowance', () => {
    const message = pdfQuotaMessage({
      allowed: false,
      used: 30,
      limit: 30,
      unlimited: false,
      plan: 'plus',
      limits: LIMITS,
    });
    expect(message).toMatch(/all 30 PDF exports on your Band 6 Plus plan/);
  });
});
