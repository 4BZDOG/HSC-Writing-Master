import { getSupabase } from './supabaseClient';
import type { AccountCopy, AccountDraft } from '../utils/draftSync';

/**
 * The account's copies of unsubmitted responses (schema §37). Every call runs as the signed-in
 * student, and the database refuses anything that is not theirs. Nothing here is cached: the
 * caller decides when to ask again.
 */

/** The account refused the request for a reason the student can act on. */
export class DraftRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DraftRejectedError';
  }
}

const SQLSTATE_REFUSED = new Set(['22023', '42501']);

const requireClient = async () => {
  const client = await getSupabase();
  if (!client) throw new Error('Supabase is not configured.');
  return client;
};

/** A PostgREST or RPC error. A refusal from the database is a DraftRejectedError; anything else is not. */
const toError = (error: { code?: string; message: string }, what: string): Error =>
  SQLSTATE_REFUSED.has(error.code ?? '')
    ? new DraftRejectedError(error.message)
    : new Error(`${what}: ${error.message}`);

export interface ResponseDraftSnapshot {
  drafts: Map<string, AccountDraft>;
  copies: AccountCopy[];
}

/** Every draft and kept copy this account holds, read in one go. */
export const fetchResponseDrafts = async (): Promise<ResponseDraftSnapshot> => {
  const client = await requireClient();
  const [drafts, copies] = await Promise.all([
    client.from('response_drafts').select('prompt_app_id, draft, elapsed_seconds, rev, updated_at'),
    client
      .from('response_draft_copies')
      .select('id, prompt_app_id, draft, elapsed_seconds, kept_at')
      .order('kept_at', { ascending: true }),
  ]);
  if (drafts.error) throw toError(drafts.error, 'Could not read your drafts');
  if (copies.error) throw toError(copies.error, 'Could not read your kept copies');

  const draftMap = new Map<string, AccountDraft>();
  for (const row of drafts.data ?? []) {
    draftMap.set(row.prompt_app_id as string, {
      rev: row.rev as number,
      text: (row.draft as string) ?? '',
      elapsed: (row.elapsed_seconds as number) ?? 0,
      updatedAt: row.updated_at as string,
    });
  }
  return {
    drafts: draftMap,
    copies: (copies.data ?? []).map((row) => ({
      id: row.id as string,
      promptId: row.prompt_app_id as string,
      text: (row.draft as string) ?? '',
      elapsed: (row.elapsed_seconds as number) ?? 0,
      keptAt: row.kept_at as string,
    })),
  };
};

export const fetchResponseDraftCopies = async (): Promise<AccountCopy[]> =>
  (await fetchResponseDrafts()).copies;

export type SaveResponseDraftResult =
  | { status: 'saved'; rev: number; elapsed: number }
  | { status: 'conflict'; draft: AccountDraft };

/**
 * Sends this device's draft, based on the revision it last saw. A save from a device that is
 * behind returns the account's copy rather than overwriting it. `keepCopy` sets the account's
 * version aside as a copy and saves over it, whatever its revision.
 */
export const saveResponseDraft = async (input: {
  promptId: string;
  text: string;
  elapsed: number;
  baseRev: number;
  keepCopy?: boolean;
}): Promise<SaveResponseDraftResult> => {
  const client = await requireClient();
  const { data, error } = await client.rpc('save_response_draft', {
    p_prompt: input.promptId,
    p_text: input.text,
    p_elapsed: Math.max(0, Math.trunc(input.elapsed) || 0),
    p_base_rev: input.baseRev,
    p_keep_copy: input.keepCopy ?? false,
  });
  if (error) throw toError(error, 'Could not save your draft');
  const result = data as Record<string, unknown>;
  if (result.status === 'conflict') {
    return {
      status: 'conflict',
      draft: {
        rev: result.rev as number,
        text: (result.draft as string) ?? '',
        elapsed: (result.elapsedSeconds as number) ?? 0,
        updatedAt: result.updatedAt as string,
      },
    };
  }
  return {
    status: 'saved',
    rev: result.rev as number,
    elapsed: (result.elapsedSeconds as number) ?? 0,
  };
};

/** Sets a version aside as a kept copy, without touching the current draft. */
export const keepResponseDraftCopy = async (input: {
  promptId: string;
  text: string;
  elapsed: number;
}): Promise<void> => {
  const client = await requireClient();
  const { error } = await client.rpc('keep_response_draft_copy', {
    p_prompt: input.promptId,
    p_text: input.text,
    p_elapsed: Math.max(0, Math.trunc(input.elapsed) || 0),
  });
  if (error) throw toError(error, 'Could not keep a copy');
};

export const deleteResponseDraftCopy = async (copyId: string): Promise<void> => {
  const client = await requireClient();
  const { error } = await client.from('response_draft_copies').delete().eq('id', copyId);
  if (error) throw toError(error, 'Could not delete the copy');
};
