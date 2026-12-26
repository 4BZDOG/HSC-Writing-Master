import { readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const role = vi.hoisted(() => ({ value: 'admin' }));
vi.mock('../../api/_lib/auth.js', () => ({
  verifyRequestAuth: async (header?: string) =>
    header ? { ok: true, userId: 'u1' } : { ok: false, status: 401 },
}));
vi.mock('../../api/_lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { role: role.value } }) }),
      }),
    }),
  }),
}));

import handler from '../../api/fetch-url';

const call = async (name: string, authorization?: string) => {
  let status = 0;
  let body: { dataUrl?: string } = {};
  const res = {
    status: (code: number) => {
      status = code;
      return res;
    },
    json: (data: unknown) => {
      body = data as { dataUrl?: string };
    },
  };
  await handler({ method: 'POST', body: { figure: name }, headers: { authorization } }, res);
  return { status, body };
};

describe('POST /api/fetch-url { figure }', () => {
  afterEach(() => {
    role.value = 'admin';
  });

  it('gives an admin the figure', async () => {
    const { status, body } = await call('se-2025-21.png', 'Bearer t');
    expect(status).toBe(200);
    expect(body.dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it('refuses anyone else', async () => {
    expect((await call('se-2025-21.png')).status).toBe(401);
    role.value = 'teacher';
    expect((await call('se-2025-21.png', 'Bearer t')).status).toBe(403);
  });

  it('reads nothing outside the figures', async () => {
    expect((await call('../manifest.json', 'Bearer t')).status).toBe(400);
  });
});

describe('api/', () => {
  it('stays within the 12 functions a Vercel Hobby deployment allows', () => {
    const routes = readdirSync('api').filter((f) => f.endsWith('.ts'));
    expect(routes.length).toBeLessThanOrEqual(12);
  });
});
