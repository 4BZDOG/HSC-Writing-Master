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

/** What became of one share. `reason` is the server's, or 'failed' when it was not reached. */
export interface ShareResult {
  shared: boolean;
  /** Set when shared: readable now, or waiting for a reviewer. */
  status?: 'approved' | 'pending';
  /** Set when not shared. */
  reason?: string;
}

const FAILED: ShareResult = { shared: false, reason: 'failed' };

/** Posts one share. Never throws, as the marking is saved already. */
const postShare = async (promptAppId: string, body: ShareBody): Promise<ShareResult> => {
  try {
    const supabase = await getSupabase();
    if (!supabase) return FAILED;
    const promptId = await resolvePromptRowId(promptAppId);
    if (!promptId) return FAILED;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return FAILED;
    const response = await fetch(SHARE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'share', promptId, ...body }),
    });
    if (!response.ok) return FAILED;
    const result = (await response.json()) as {
      shared?: boolean;
      status?: string;
      reason?: string;
    };
    if (result.shared) {
      return { shared: true, status: result.status === 'approved' ? 'approved' : 'pending' };
    }
    return { shared: false, reason: result.reason ?? 'failed' };
  } catch {
    // Fail open: the student's own record is saved.
    return FAILED;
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
export const shareImprovedWork = (
  promptAppId: string,
  improved: ImprovedShare
): Promise<ShareResult> => postShare(promptAppId, { kind: 'improved', ...improved });

/**
 * Shares the student's own latest marked answer to a question, when they ask to. The
 * server reads the text from their saved response, so only that answer can go out.
 */
export const shareOwnResponse = (promptAppId: string): Promise<ShareResult> =>
  postShare(promptAppId, { kind: 'response', authorship: 'human' });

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

/** One shared copy of the student's work on a question, as the library holds it. */
export interface MyCopy {
  kind: 'response' | 'improved';
  status: string;
  sharedAt: string;
  answer: string;
}

/** The student's sharing answers, with what is saved and shared for one question. */
export interface PromptSharing extends SharingState {
  /** The latest marked answer on the student's account, which is the one a share sends. */
  latestDraft: string | null;
  latestMarkedAt: string | null;
  copies: MyCopy[];
}

/**
 * Where a student's work on one question stands. Null for anyone who is not a signed-in
 * student, and whenever any part of it cannot be read: the panel then says nothing about
 * sharing, rather than calling an answer private that may not be.
 */
export const fetchPromptSharing = async (promptAppId: string): Promise<PromptSharing | null> => {
  const state = await fetchSharingState();
  if (!state?.student) return null;
  try {
    const supabase = await getSupabase();
    if (!supabase) return null;
    const promptId = await resolvePromptRowId(promptAppId);
    if (!promptId) return null;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return null;
    const [response, copies] = await Promise.all([
      supabase
        .from('responses')
        .select('draft, overall_mark, updated_at')
        .eq('user_id', auth.user.id)
        .eq('prompt_id', promptId)
        .maybeSingle<{
          draft: string | null;
          overall_mark: number | null;
          updated_at: string | null;
        }>(),
      supabase.rpc('my_student_copies').eq('prompt_id', promptId),
    ]);
    if (response.error || copies.error) return null;
    const marked = response.data?.overall_mark != null ? response.data : null;
    return {
      ...state,
      latestDraft: marked?.draft ?? null,
      latestMarkedAt: marked?.updated_at ?? null,
      copies: (
        (copies.data ?? []) as {
          kind: MyCopy['kind'];
          status: string;
          shared_at: string;
          answer: string;
        }[]
      ).map((c) => ({
        kind: c.kind,
        status: c.status,
        sharedAt: c.shared_at,
        answer: c.answer,
      })),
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
