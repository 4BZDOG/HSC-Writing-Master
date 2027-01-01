import { STORAGE_KEYS } from '../utils/storageUtils';
import { getSupabase } from './supabaseClient';
import { isSupabaseConfigured } from './supabaseConfig';

/**
 * Whether the sign-in this tab opened with is still there.
 *
 * The app shows who is signed in from a user it cached at sign-in. The session itself is in
 * localStorage, shared by every tab, and it can go while a tab is open: Log Out in another tab
 * removes it, Log Out on another device revokes it, and so does an expired refresh token. Every
 * request after that goes out as nobody, so the tab looked signed in while nothing it wrote
 * reached the account.
 *
 * The stored session is the evidence, rather than an auth event with no session in it. A device
 * that is offline can be told "no session" for now and still hold one, and it is not signed out.
 */

const SESSION_KEY = /^sb-.*-auth-token$/;

/**
 * The account the stored session belongs to: null when there is no session, and undefined when it
 * cannot be read, which says nothing either way.
 */
export const storedSessionAccount = (): string | null | undefined => {
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key || !SESSION_KEY.test(key)) continue;
      const session = JSON.parse(storage.getItem(key) ?? 'null') as {
        user?: { id?: unknown };
      } | null;
      return typeof session?.user?.id === 'string' ? session.user.id : undefined;
    }
    return null;
  } catch {
    return undefined;
  }
};

/**
 * Calls `onChange(true)` when the session for `accountId` goes, or is replaced by another
 * account's, and `onChange(false)` if that account signs back in, in this tab or another.
 *
 * Only a session that was seen first can end. Where storage is blocked there is never one to see,
 * and the tab is left alone. Returns the way to stop.
 */
export const watchSession = (
  accountId: string,
  onChange: (ended: boolean) => void
): (() => void) => {
  if (!isSupabaseConfigured || typeof window === 'undefined') return () => {};

  let seen = false;
  let ended = false;
  let stopped = false;
  let unsubscribe = () => {};

  const check = () => {
    if (stopped) return;
    const holder = storedSessionAccount();
    if (holder === undefined) return;
    if (holder === accountId) {
      seen = true;
      if (!ended) return;
      ended = false;
      onChange(false);
    } else if (seen && !ended) {
      ended = true;
      onChange(true);
    }
  };

  // Another tab changed the session. A null key is the whole store being cleared.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || SESSION_KEY.test(event.key)) check();
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') check();
  };

  check();
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', onVisible);

  // This tab's own client removes the session when the server refuses to refresh it.
  void getSupabase()
    .then((client) => {
      if (!client || stopped) return;
      const { data } = client.auth.onAuthStateChange(() => check());
      unsubscribe = () => data.subscription.unsubscribe();
    })
    .catch(() => {});

  return () => {
    stopped = true;
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', onVisible);
    unsubscribe();
  };
};

/**
 * Lets go of the user this device cached, once their session has ended, so the sign-in page shows.
 *
 * Not `authService.logout`: that signs out whoever holds the session now, and on a shared computer
 * that can be the next student, in another tab. Their cached user is left alone for the same reason.
 */
export const forgetEndedSession = (): void => {
  if (storedSessionAccount() !== null) return;
  try {
    window.localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
  } catch {
    // Storage is unavailable, so nothing was cached.
  }
};
