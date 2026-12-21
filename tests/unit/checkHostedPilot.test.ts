import { describe, expect, it, vi } from 'vitest';
import { checkHostedPilot } from '../../scripts/checkHostedPilot.mjs';

const env = {
  PILOT_URL: 'https://pilot.example.test',
  SUPABASE_URL: 'https://pilot.supabase.co',
  SUPABASE_ANON_KEY: 'example-public-key',
  PILOT_STUDENT_EMAIL: 'pilot@example.test',
  PILOT_STUDENT_PASSWORD: 'synthetic-password',
  STRIPE_SECRET_KEY: 'sk_test_example',
  STRIPE_PLUS_MONTHLY_PRICE_ID: 'price_monthly',
};

const responses = () => [
  Response.json({
    livemode: false,
    active: true,
    currency: 'aud',
    recurring: { interval: 'month', interval_count: 1 },
    unit_amount: 1900,
  }),
  Response.json({ prices: { plusMonthly: { currency: 'aud', interval: 'month', amount: 19 } } }),
  Response.json({ error: 'Missing stripe-signature header.' }, { status: 400 }),
  Response.json({ access_token: 'session', user: { id: 'student', email_confirmed_at: 'today' } }),
  Response.json([{ role: 'student' }]),
  Response.json([]),
];

describe('hosted pilot readiness', () => {
  it('checks sandbox billing and reads the confirmed student account without creating a purchase', async () => {
    const queue = responses();
    const request = vi.fn(async (_url, _options) => queue.shift()!);
    await expect(checkHostedPilot(env, request)).resolves.toBeUndefined();
    expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/v1/prices/price_monthly',
      '/api/prices',
      '/api/stripe-webhook',
      '/auth/v1/token',
      '/rest/v1/profiles',
      '/rest/v1/student_subject_preferences',
    ]);
    expect(request.mock.calls[4][1].headers.Authorization).toBe('Bearer session');
  });

  it('rejects a live Stripe key before issuing any requests', async () => {
    const request = vi.fn();
    await expect(
      checkHostedPilot({ ...env, STRIPE_SECRET_KEY: 'sk_live_example' }, request)
    ).rejects.toThrow('sandbox key');
    expect(request).not.toHaveBeenCalled();
  });

  it('reports an unpublished hosted offer before attempting student sign-in', async () => {
    const queue = responses();
    queue[1] = Response.json({ prices: {} });
    const request = vi.fn(async () => queue.shift()!);
    await expect(checkHostedPilot(env, request)).rejects.toThrow('hosted monthly Plus offer');
    expect(request).toHaveBeenCalledTimes(2);
  });
});
