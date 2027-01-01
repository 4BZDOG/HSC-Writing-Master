import type { StaffRegistrationRequest } from './staffRegistrationService';
import { discardAttempts } from './attemptQueue';
import { discardJournal } from './attemptJournal';
import {
  discardLocalStudentSubjects,
  loadStudentSubjects,
  type StudentSubjects,
} from './studentSubjects';
import { discardClassRecords } from './classRecordStore';
import type { User } from '../types';
import { authService } from './authService';
import { isSupabaseConfigured } from './supabaseConfig';
import { getSupabase } from './supabaseClient';
import { postBillingJson } from './entitlements';
import { deleteUserProfile, discardCourseCache } from '../utils/storageUtils';
import { clearPendingDraft } from '../utils/pendingDraft';
import { AGREEMENT_VERSION, LEGAL_CONFIG } from '../data/legalContent';

/**
 * Data rights — access, export and erasure.
 *
 * The Privacy Notice tells users they can see what we hold, take a copy, and
 * have it deleted. This is what makes that true. A promise in an agreement
 * that the product cannot honour is worse than no promise at all, and
 * "email us and we'll do it manually" is not an answer at the scale of a
 * cohort.
 *
 * Both operations are scoped strictly to the CALLER. Export reads only rows
 * the user's own session can read (RLS does the enforcing, not this file), and
 * deletion goes through a security-definer RPC that derives the target from
 * `auth.uid()` — there is deliberately no "delete user X" parameter anywhere
 * in this path.
 */

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export interface ExportedResponse {
  promptId: string | null;
  answer: string | null;
  mark: number | null;
  band: number | null;
  /** The full marking result the AI returned, as stored. */
  evaluation: unknown;
  submittedAt: string | null;
}

export interface DataExport {
  exportedAt: string;
  exportedBy: string;
  product: string;
  /** What this file does and does not contain — the file has to explain itself. */
  notes: string[];
  account: {
    username: string;
    displayName: string;
    role: string;
    plan?: string;
  };
  agreement: User['agreement'];
  preferences: User['preferences'];
  subjects?: StudentSubjects;
  progress: User['stats'];
  staffRegistrationRequests?: Omit<StaffRegistrationRequest, 'user_id'>[];
  /** Empty in mock/guest mode, where nothing is stored server-side. */
  responses: ExportedResponse[];
  /** Unsubmitted responses held on the account, so a second device can pick them up (schema §37). */
  unsubmittedDrafts?: ExportedDraft[];
  /** Versions set aside when two devices disagreed about a response (schema §37). */
  keptDraftCopies?: ExportedDraft[];
  /** The copies of this student's own work that are in the shared library (schema §40). */
  sharedCopies?: ExportedSharedCopy[];
}

export interface ExportedSharedCopy {
  promptId: string;
  /** 'response' (the marked answer) or 'improved' (the AI-improved version). */
  kind: string;
  /** 'approved' when readers can see it, 'pending' while a reviewer checks it. */
  status: string;
  sharedAt: string | null;
  answer: string;
}

export interface ExportedDraft {
  promptId: string | null;
  answer: string;
  elapsedSeconds: number;
  savedAt: string | null;
}

/**
 * Everything we hold about the signed-in user, as one JSON document.
 *
 * Curriculum content is deliberately NOT included: courses, topics and
 * questions are the app's material, not the user's personal data, and bundling
 * megabytes of syllabus into a personal export buries the part that is
 * actually about them.
 */
export const buildDataExport = async (user: User): Promise<DataExport> => {
  const subjects = user.role === 'user' ? await loadStudentSubjects(user) : null;
  const responses: ExportedResponse[] = [];
  let responsesAvailable = false;
  let staffRegistrationRequests: DataExport['staffRegistrationRequests'];
  let unsubmittedDrafts: ExportedDraft[] | undefined;
  let keptDraftCopies: ExportedDraft[] | undefined;
  let sharedCopies: ExportedSharedCopy[] | undefined;

  if (isSupabaseConfigured && user.role !== 'guest') {
    try {
      const supabase = await getSupabase();
      if (!supabase) throw new Error('Supabase is not configured.');
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user?.id;
      if (userId) {
        // Scoped explicitly as well as by RLS: a teacher's session can read the
        // responses of students in the classes they teach (schema §19,
        // `can_view_student`), and a personal-data export must never quietly
        // widen into somebody else's work.
        const { data, error } = await supabase
          .from('responses')
          .select('prompt_id, draft, overall_mark, overall_band, evaluation, updated_at')
          .eq('user_id', userId);
        if (!error && data) {
          responsesAvailable = true;
          data.forEach((row) => {
            responses.push({
              promptId: (row.prompt_id as string) ?? null,
              answer: (row.draft as string) ?? null,
              mark: (row.overall_mark as number) ?? null,
              band: (row.overall_band as number) ?? null,
              // The marking itself is data about the user too — an export that
              // returns your words but not the feedback on them is half a copy.
              evaluation: row.evaluation ?? null,
              submittedAt: (row.updated_at as string) ?? null,
            });
          });
        }
        // The student's own shared copies (schema §40), through a function that
        // returns only the caller's rows. Left out, not guessed, if it is missing.
        if (user.role === 'user') {
          try {
            const copies = await supabase.rpc('my_student_copies');
            if (copies && !copies.error && Array.isArray(copies.data)) {
              sharedCopies = (
                copies.data as Array<{
                  prompt_id: string;
                  kind: string;
                  status: string;
                  shared_at: string | null;
                  answer: string;
                }>
              ).map((row) => ({
                promptId: row.prompt_id,
                kind: row.kind,
                status: row.status,
                sharedAt: row.shared_at ?? null,
                answer: row.answer,
              }));
            }
          } catch {
            /* A failed copies read leaves them out; the rest of the export is still made. */
          }
        }
        const staff = await supabase
          .from('staff_registration_requests')
          .select(
            'kind,status,contact_name,contact_email,school_name,locality,representative_role,school_intent,requested_at,decided_at'
          )
          .eq('user_id', userId);
        if (!staff.error && staff.data)
          staffRegistrationRequests = staff.data as DataExport['staffRegistrationRequests'];
        const drafts = await supabase
          .from('response_drafts')
          .select('prompt_app_id, draft, elapsed_seconds, updated_at')
          .eq('user_id', userId);
        if (!drafts.error && drafts.data) {
          unsubmittedDrafts = drafts.data.map((row) => ({
            promptId: (row.prompt_app_id as string) ?? null,
            answer: (row.draft as string) ?? '',
            elapsedSeconds: (row.elapsed_seconds as number) ?? 0,
            savedAt: (row.updated_at as string) ?? null,
          }));
        }
        const copies = await supabase
          .from('response_draft_copies')
          .select('prompt_app_id, draft, elapsed_seconds, kept_at')
          .eq('user_id', userId);
        if (!copies.error && copies.data) {
          keptDraftCopies = copies.data.map((row) => ({
            promptId: (row.prompt_app_id as string) ?? null,
            answer: (row.draft as string) ?? '',
            elapsedSeconds: (row.elapsed_seconds as number) ?? 0,
            savedAt: (row.kept_at as string) ?? null,
          }));
        }
      }
    } catch {
      /* Offline or unreachable — the export still carries everything held
         locally, and says so in `notes` rather than pretending to be
         complete. */
    }
  }

  const notes = [
    'This file contains the personal data held about your account.',
    'Curriculum content (courses, topics, questions, sample answers) is not included — it is the app’s material, not your personal data.',
    ...(unsubmittedDrafts || keptDraftCopies
      ? [
          'Unsubmitted responses kept on your account, and any copies you set aside when two devices disagreed, are included below.',
        ]
      : []),
    responsesAvailable
      ? 'Your saved responses are included below.'
      : user.role === 'guest'
        ? 'You are using a guest session, so nothing is stored on our servers — only what is in this browser.'
        : 'Saved responses could not be read (this deployment may store everything locally, or the server was unreachable). Anything still in your browser is not lost.',
    `Agreement version currently published: ${AGREEMENT_VERSION}.`,
  ];

  return {
    exportedAt: new Date().toISOString(),
    exportedBy: user.username,
    product: LEGAL_CONFIG.productName,
    notes,
    account: {
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      ...(user.stripePlan ? { plan: user.stripePlan } : {}),
    },
    agreement: user.agreement,
    preferences: user.preferences,
    ...(subjects ? { subjects } : {}),
    progress: user.stats,
    ...(staffRegistrationRequests ? { staffRegistrationRequests } : {}),
    responses,
    ...(unsubmittedDrafts ? { unsubmittedDrafts } : {}),
    ...(keptDraftCopies ? { keptDraftCopies } : {}),
    ...(sharedCopies ? { sharedCopies } : {}),
  };
};

const slugify = (value: string): string =>
  value.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '') || 'account';

/** Build the export and hand it to the browser as a download. */
export const downloadMyData = async (user: User): Promise<void> => {
  const payload = await buildDataExport(user);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `my-data-${slugify(user.username)}-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Revoking immediately can cancel the download in some browsers; a tick is
  // enough for the navigation to have started.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// ---------------------------------------------------------------------------
// Erasure
// ---------------------------------------------------------------------------

export interface DeletionResult {
  ok: boolean;
  /** Shown to the user verbatim — every failure here needs a next step. */
  message: string;
}

/**
 * Delete the signed-in user's account.
 *
 * Server-side this calls `delete_my_account()` (schema §16), which derives the
 * target from `auth.uid()` and removes the auth user; the profile, responses
 * and usage rows follow by cascade. Questions and sample answers the user
 * contributed to the shared library survive with their author unlinked — other
 * schools are relying on it, and it carries no personal data once `created_by`
 * is nulled. Copies of the user's own work that were shared (schema §40) are
 * deleted instead, by a trigger on the profile. The Privacy Notice says exactly this.
 *
 * Before that, `/api/prepare-account-deletion` cancels in Stripe every subscription
 * the user holds or pays for, because the database cannot reach Stripe: a parent's
 * deleted account would otherwise go on paying for their child, and a child's would
 * leave the parent paying for an account that is gone. If that step refuses (a school
 * licence the user bought) or fails, nothing is deleted and its sentence is shown.
 *
 * Local state is cleared either way, so a deleted account cannot be restored
 * from the browser cache on the next boot.
 */
export const deleteMyAccount = async (user: User): Promise<DeletionResult> => {
  if (user.role === 'guest') {
    await deleteUserProfile(user.username);
    return {
      ok: true,
      message: 'Guest session cleared. Nothing about a guest session is stored on our servers.',
    };
  }

  if (isSupabaseConfigured) {
    // The client is fetched BEFORE billing is ended: if the library cannot load,
    // nothing has been cancelled and nothing deleted, and the person can retry.
    const supabase = await getSupabase().catch(() => null);
    if (!supabase) {
      return {
        ok: false,
        message: 'Could not reach the server. Please check your connection and try again.',
      };
    }
    const billing = await endBillingBeforeDeletion();
    if (billing.ok === false) return billing;

    try {
      const { error } = await supabase.rpc('delete_my_account');
      if (error) {
        // A live subscription blocks deletion (schema §16), and the server's sentence
        // says what to cancel first. It is shown as written: "contact an administrator"
        // would send them to someone who cannot cancel their plan for them.
        if (error.code === 'P0001' && /cancel/i.test(error.message ?? '')) {
          return { ok: false, message: error.message };
        }
        // Otherwise the most likely cause is a database that has not run schema §16.
        // Say so plainly rather than leaving the user thinking it worked.
        return {
          ok: false,
          message:
            'We could not delete your account automatically. Please contact ' +
            (LEGAL_CONFIG.contact || 'your school administrator') +
            ' and your data will be removed manually.',
        };
      }
    } catch {
      return {
        ok: false,
        message: 'Could not reach the server. Please check your connection and try again.',
      };
    }
  }

  const cleared = user.accountId
    ? await Promise.all([
        discardAttempts(user.accountId),
        discardJournal(user.accountId),
        discardClassRecords(user.accountId),
        discardCourseCache(user.accountId),
      ]).then(
        () => true,
        () => false
      )
    : true;
  if (user.accountId) clearPendingDraft(user.accountId);
  discardLocalStudentSubjects(user);
  await deleteUserProfile(user.username);
  authService.logout();
  if (!cleared)
    return {
      ok: true,
      message: 'Account deleted. Clear site data on this device to remove any pending answers.',
    };
  return { ok: true, message: 'Your account and data have been deleted.' };
};

/**
 * Statuses that mean no billing server answered: the request never arrived (null), a
 * static host with no API (404, 405), or a server without the Supabase service role
 * (501). None of these can be holding a Stripe subscription it could cancel, so deletion
 * goes on, and `delete_my_account()` still refuses while a plan would renew (schema §16).
 */
const NO_BILLING_SERVER = new Set<number | null>([null, 404, 405, 501]);

/**
 * Asks the server to end the user's subscriptions in Stripe. `ok: false` carries the
 * sentence to show, and means nothing has been deleted.
 */
const endBillingBeforeDeletion = async (): Promise<{ ok: true } | DeletionResult> => {
  const { data, error, status } = await postBillingJson<{ cancelled?: number }>(
    '/api/prepare-account-deletion',
    {},
    'We could not cancel your subscription, so your account has not been deleted. Please try again.'
  );
  if (data || NO_BILLING_SERVER.has(status)) return { ok: true };
  return { ok: false, message: error ?? 'Please try again.' };
};
