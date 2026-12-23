/**
 * The response a guest had open when they pressed "Sign in for AI marking".
 *
 * A guest's work is kept apart from every account (`cacheScope` in `useSyllabusData`), so signing
 * in used to leave the words behind. This carries that one response across the sign-in, to be
 * OFFERED to the student afterwards. It is never put into an account by itself: school computers
 * are shared, and the person who signs in may not be the person who wrote it.
 *
 * - sessionStorage: it belongs to this tab, survives the redirect to Google or Microsoft and back,
 *   and goes when the tab closes.
 * - The first account to sign in claims it. Any other account gets nothing.
 * - Nobody can claim it after `CLAIM_WINDOW_MS`, so a tab left on the sign-in page goes stale.
 *
 * The guest's own copy is not touched, so declining the offer, or losing it, loses no words.
 * Every access is wrapped: storage that is blocked or full makes this a no-op.
 */

export const GUEST_DRAFT_KEY = 'hsc.guestDraft';

/** Long enough to create an account and confirm its email. */
const CLAIM_WINDOW_MS = 30 * 60 * 1000;

export interface GuestDraft {
  promptId: string;
  text: string;
  /** When the guest left to sign in. */
  at: number;
}

interface StoredGuestDraft extends GuestDraft {
  /** The account it has been offered to, once one has signed in. */
  claimedBy?: string;
}

export const clearGuestDraft = (): void => {
  try {
    window.sessionStorage.removeItem(GUEST_DRAFT_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
};

const write = (draft: StoredGuestDraft): boolean => {
  try {
    window.sessionStorage.setItem(GUEST_DRAFT_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
};

const read = (): StoredGuestDraft | null => {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(GUEST_DRAFT_KEY) ?? 'null');
    if (typeof value !== 'object' || value === null) return null;
    const v = value as Record<string, unknown>;
    if (typeof v.promptId !== 'string' || typeof v.text !== 'string') return null;
    if (typeof v.at !== 'number' || !v.text.trim()) return null;
    if (v.claimedBy !== undefined && typeof v.claimedBy !== 'string') return null;
    return {
      promptId: v.promptId,
      text: v.text,
      at: v.at,
      ...(typeof v.claimedBy === 'string' ? { claimedBy: v.claimedBy } : {}),
    };
  } catch {
    return null;
  }
};

const isStale = (draft: GuestDraft, now: number): boolean =>
  now - draft.at > CLAIM_WINDOW_MS || draft.at > now;

/** Keeps the guest's open response for whoever signs in next in this tab. */
export const keepGuestDraft = (
  draft: { promptId: string; text: string },
  now = Date.now()
): void => {
  if (!draft.text.trim()) return;
  write({ promptId: draft.promptId, text: draft.text, at: now });
};

/** The response waiting for a sign-in, or null once it is claimed or stale. */
export const waitingGuestDraft = (now = Date.now()): GuestDraft | null => {
  const draft = read();
  return draft && !draft.claimedBy && !isStale(draft, now) ? draft : null;
};

/**
 * The response to offer to `accountId`, claiming it for that account. Anything it may not have
 * (claimed by another account, stale, or no account at all) is removed.
 */
export const claimGuestDraft = (
  accountId: string | undefined,
  now = Date.now()
): GuestDraft | null => {
  const draft = read();
  const allowed =
    draft && accountId && (draft.claimedBy ? draft.claimedBy === accountId : !isStale(draft, now));
  // A claim that cannot be recorded is not made, or the next account could make it too.
  if (!allowed || !write({ ...draft, claimedBy: accountId })) {
    clearGuestDraft();
    return null;
  }
  return { promptId: draft.promptId, text: draft.text, at: draft.at };
};
