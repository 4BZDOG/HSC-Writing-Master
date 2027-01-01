/**
 * A student's own work in the shared library (schema §40, opt-in from 15).
 *
 * Sharing is off until the student says yes, and a student who says they are
 * under 15 is never offered it. The browser only asks. Whether a copy is made,
 * and whether it is public, is decided by api/_lib/shareStudentWork.ts from the
 * profile and the database. This module sends the request after the marked answer
 * has been saved, and reads or sets the student's answer and switch. Every share
 * call fails open: the marking is already saved, so a failed share costs only the
 * library copy.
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

/** The student's answers to the sharing question, and the switch. */
export interface SharingState {
  /** The account is a student's. Only students are asked. */
  student: boolean;
  /** `profiles.sharing_on`: the switch. */
  on: boolean;
  /** `profiles.sharing_asked_at`: when the student answered the question, or null. */
  askedAt: string | null;
  /** `profiles.sharing_under_15`: the student said they are under 15. */
  under15: boolean;
}

/**
 * The student's sharing answers. Null when they cannot be read, which is the case
 * until schema §40 is applied. Nothing is shown then, and nothing is shared.
 */
export const fetchSharingState = async (): Promise<SharingState | null> => {
  try {
    const supabase = await getSupabase();
    if (!supabase) return null;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return null;
    const { data, error } = await supabase
      .from('profiles')
      .select('role, sharing_on, sharing_asked_at, sharing_under_15')
      .eq('id', auth.user.id)
      .maybeSingle<{
        role: string | null;
        sharing_on: boolean | null;
        sharing_asked_at: string | null;
        sharing_under_15: boolean | null;
      }>();
    if (error || !data) return null;
    return {
      student: data.role === 'student',
      on: data.sharing_on === true,
      askedAt: data.sharing_asked_at ?? null,
      under15: data.sharing_under_15 === true,
    };
  } catch {
    return null;
  }
};

/**
 * Records the student's answer to the question: yes (from 15) or no, and their
 * age group. Answering under 15 turns sharing off, on the server as well. "Not
 * now" is not sent: nothing is recorded for it. Resolves false when the answer
 * was not saved.
 */
export const answerSharingQuestion = async (answer: {
  share: boolean;
  under15: boolean;
}): Promise<boolean> => {
  try {
    const supabase = await getSupabase();
    if (!supabase) return false;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return false;
    const { data, error } = await supabase
      .from('profiles')
      .update({
        sharing_on: answer.share && !answer.under15,
        sharing_under_15: answer.under15,
        sharing_asked_at: new Date().toISOString(),
      })
      .eq('id', auth.user.id)
      .select('id');
    return !error && (data?.length ?? 0) > 0;
  } catch {
    return false;
  }
};

/**
 * Sets the switch from the profile. Turning it off deletes the copies on the
 * server (a trigger on profiles, schema §40), so nothing here has to do that.
 * Resolves false when the change was not saved.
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
