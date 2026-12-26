/**
 * A figure from a past HSC paper, for an admin. The public files leave these out while
 * past questions are hidden (scripts/stripPastHsc.mjs), so the copy bundled with the
 * function (vercel.json `includeFiles`) is given to a signed-in admin and nobody else.
 *
 * Served through POST /api/fetch-url `{ figure }` rather than a route of its own: Vercel's
 * Hobby plan allows 12 functions and api/ already holds 12.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getSupabaseAdmin } from './supabaseAdmin.js';

interface ResponseLike {
  status: (code: number) => ResponseLike;
  json: (data: unknown) => void;
  setHeader?: (name: string, value: string) => void;
}

const NAME = /^[a-z0-9][a-z0-9_-]*\.(png|jpg|jpeg|webp)$/i;

export async function sendPastFigure(
  userId: string | undefined,
  name: unknown,
  res: ResponseLike
): Promise<void> {
  res.setHeader?.('Cache-Control', 'private, no-store');
  const admin = userId ? getSupabaseAdmin() : null;
  const profile = admin
    ? await admin.from('profiles').select('role').eq('id', userId).maybeSingle()
    : null;
  if (profile?.data?.role !== 'admin') {
    res.status(403).json({ error: 'Admins only.' });
    return;
  }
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
