import { getSupabase } from './supabaseClient';
import { isSupabaseConfigured } from './supabaseConfig';

/** A hidden past-paper figure, which only a signed-in admin is given. Null otherwise. */
export const fetchPastFigure = async (src: string): Promise<string | null> => {
  if (!isSupabaseConfigured) return null;
  const name = /(?:^|\/)courseData\/images\/([^/]+)$/.exec(src)?.[1];
  if (!name) return null;
  try {
    const client = await getSupabase();
    const token = (await client?.auth.getSession())?.data.session?.access_token;
    if (!token) return null;
    const res = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ''}/api/fetch-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ figure: name }),
    });
    return res.ok ? (((await res.json()) as { dataUrl?: string }).dataUrl ?? null) : null;
  } catch {
    return null;
  }
};
