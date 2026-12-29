/**
 * A student's own work in the shared library (schema §40, opt-out).
 *
 * The browser only asks. Whether a copy is made, and whether it is public, is
 * decided by api/share-student-work.ts from the profile and the database. This
 * module sends the request after the marked answer has been saved, and reads or
 * sets the student's switch. Every call fails open: the marking is already
 * saved, so a failed share costs only the library copy.
 */
import { getSupabase } from './supabaseClient';
import { resolvePromptRowId } from './contributionService';

const SHARE_ENDPOINT = `${(import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')}/api/screen-contribution`;

export interface ImprovedShare {
  text: string;
  mark: number;
  band: number;
}

/**
 * What the marking produced, for the save queue to share once it is saved.
 * `authorship` is the verdict on the student's own words; only 'human' is
 * shared as a student response. `improved` is the AI-improved version, when
 * the marking produced one.
 */
export interface ShareAs {
  authorship: 'human' | 'ai-human' | 'ai';
  improved?: ImprovedShare;
}

type ShareBody =
  | { kind: 'response'; authorship: 'human' | 'ai-human' | 'ai' }
  | ({ kind: 'improved' } & ImprovedShare);

/** Posts one share. Returns quietly on any failure, as the marking is saved already. */
const postShare = async (promptAppId: string, body: ShareBody): Promise<void> => {
  try {
    const supabase = await getSupabase();
    if (!supabase) return;
    const promptId = await resolvePromptRowId(promptAppId);
    if (!promptId) return;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch(SHARE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'share', promptId, ...body }),
    });
  } catch {
    /* Fail open: the student's own record is saved. */
  }
};

/** Shares what a save produced. Called once the marked response is in the database. */
export const shareMarkedWork = async (promptAppId: string, share: ShareAs): Promise<void> => {
  if (share.authorship === 'human') {
    await postShare(promptAppId, { kind: 'response', authorship: 'human' });
  }
  if (share.improved) {
    await postShare(promptAppId, { kind: 'improved', ...share.improved });
  }
};

/** Shares an AI-improved version produced on request, after the marked response is saved. */
export const shareImprovedWork = (promptAppId: string, improved: ImprovedShare): Promise<void> =>
  postShare(promptAppId, { kind: 'improved', ...improved });

/**
 * The student's switch. Null when it cannot be read, which is the case until
 * schema §40 is applied. The switch is then not shown, and nothing is shared.
 */
export const fetchSharingOn = async (): Promise<boolean | null> => {
  try {
    const supabase = await getSupabase();
    if (!supabase) return null;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return null;
    const { data, error } = await supabase
      .from('profiles')
      .select('sharing_on')
      .eq('id', auth.user.id)
      .maybeSingle<{ sharing_on: boolean }>();
    if (error || !data) return null;
    return data.sharing_on;
  } catch {
    return null;
  }
};

/**
 * Sets the switch. Turning it off archives the copies on the server (a trigger
 * on profiles, schema §40), so nothing here has to do that. Resolves false when
 * the change was not saved.
 */
export const setSharingOn = async (on: boolean): Promise<boolean> => {
  try {
    const supabase = await getSupabase();
    if (!supabase) return false;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return false;
    const { data, error } = await supabase
      .from('profiles')
      .update({ sharing_on: on })
      .eq('id', auth.user.id)
      .select('id');
    return !error && (data?.length ?? 0) > 0;
  } catch {
    return false;
  }
};
