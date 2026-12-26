/**
 * POST /api/past-figure  { name }
 *
 * A figure from a past HSC paper, for an admin. The public files leave these out while
 * past questions are hidden (scripts/stripPastHsc.mjs), so the copy bundled with this
 * function (vercel.json `includeFiles`) is served to a signed-in admin and nobody else.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyRequestAuth } from './_lib/auth.js';
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';

interface RequestLike {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}
interface ResponseLike {
  status: (code: number) => ResponseLike;
  json: (data: unknown) => void;
  setHeader?: (name: string, value: string) => void;
}

const NAME = /^[a-z0-9][a-z0-9_-]*\.(png|jpg|jpeg|webp)$/i;

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  res.setHeader?.('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }
  const header = req.headers?.authorization;
  const auth = await verifyRequestAuth(Array.isArray(header) ? header[0] : header);
  if (!auth.ok || !auth.userId) {
    res.status(401).json({ error: 'Sign in first.' });
    return;
  }
  const admin = getSupabaseAdmin();
  const profile = admin
    ? await admin.from('profiles').select('role').eq('id', auth.userId).maybeSingle()
    : null;
  if (profile?.data?.role !== 'admin') {
    res.status(403).json({ error: 'Admins only.' });
    return;
  }
  const name = (req.body as { name?: unknown } | undefined)?.name;
  if (typeof name !== 'string' || !NAME.test(name)) {
    res.status(400).json({ error: 'Unknown figure.' });
    return;
  }
  try {
    const bytes = await readFile(join(process.cwd(), 'public/courseData/images', name));
    const type = /\.png$/i.test(name)
      ? 'image/png'
      : /\.webp$/i.test(name)
        ? 'image/webp'
        : 'image/jpeg';
    res.status(200).json({ dataUrl: `data:${type};base64,${bytes.toString('base64')}` });
  } catch {
    res.status(404).json({ error: 'Unknown figure.' });
  }
}
