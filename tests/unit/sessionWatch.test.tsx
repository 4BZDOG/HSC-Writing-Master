import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';

const auth = vi.hoisted(() => ({
  listener: undefined as undefined | (() => void),
  unsubscribe: vi.fn(),
  configured: true,
}));

vi.mock('../../services/supabaseClient', () => ({
  getSupabase: async () => ({
    auth: {
      onAuthStateChange: (callback: () => void) => {
        auth.listener = callback;
        return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
      },
    },
  }),
}));
vi.mock('../../services/supabaseConfig', () => ({
  get isSupabaseConfigured() {
    return auth.configured;
  },
}));

import { useSessionEnded } from '../../hooks/useSessionEnded';
import { forgetEndedSession, storedSessionAccount } from '../../services/sessionWatch';
import SessionEndedNotice from '../../components/SessionEndedNotice';
import { STORAGE_KEYS } from '../../utils/storageUtils';

const KEY = 'sb-stub-auth-token';
const hold = (id: string) =>
  window.localStorage.setItem(KEY, JSON.stringify({ access_token: 'a', user: { id } }));

/** What this tab hears when another tab changes the stored session. */
const fromAnotherTab = (key: string | null = KEY) =>
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });

const mount = async (accountId: string | undefined = 'student-1') => {
  const hook = renderHook((props: { id?: string }) => useSessionEnded(props.id), {
    initialProps: { id: accountId },
  });
  await act(async () => {});
  return hook;
};

beforeEach(() => {
  window.localStorage.clear();
  auth.listener = undefined;
  auth.unsubscribe.mockClear();
  auth.configured = true;
});
afterEach(() => vi.restoreAllMocks());

describe('useSessionEnded', () => {
  it('says so when Log Out in another tab removes the session', async () => {
    hold('student-1');
    const { result } = await mount();
    expect(result.current).toBe(false);

    window.localStorage.removeItem(KEY);
    fromAnotherTab();
    expect(result.current).toBe(true);
  });

  it('says so when this tab is refused a new session', async () => {
    hold('student-1');
    const { result } = await mount();

    window.localStorage.removeItem(KEY);
    act(() => auth.listener?.());
    expect(result.current).toBe(true);
  });

  it('says so when it is noticed only on coming back to the tab', async () => {
    hold('student-1');
    const { result } = await mount();

    window.localStorage.removeItem(KEY);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(result.current).toBe(true);
  });

  it('counts another account signing in as the end of this one', async () => {
    hold('student-1');
    const { result } = await mount();

    hold('student-2');
    fromAnotherTab();
    expect(result.current).toBe(true);
  });

  it('clears when the same account signs back in from another tab', async () => {
    hold('student-1');
    const { result } = await mount();
    window.localStorage.removeItem(KEY);
    fromAnotherTab();

    hold('student-1');
    fromAnotherTab();
    expect(result.current).toBe(false);
  });

  it('is not fooled by an auth event while the session is still stored', async () => {
    hold('student-1');
    const { result } = await mount();

    // Offline, the client can report no session and still be holding one.
    act(() => auth.listener?.());
    fromAnotherTab('something-else');
    expect(result.current).toBe(false);
  });

  it('never reports the end of a session it has not seen', async () => {
    const { result } = await mount();
    fromAnotherTab();
    expect(result.current).toBe(false);
  });

  it('says nothing when the stored session cannot be read', async () => {
    hold('student-1');
    const { result } = await mount();

    window.localStorage.setItem(KEY, '{not json');
    fromAnotherTab();
    expect(result.current).toBe(false);
  });

  it('starts clean when the same account signs in again on this page', async () => {
    hold('student-1');
    const { result, rerender } = await mount();
    window.localStorage.removeItem(KEY);
    fromAnotherTab();

    rerender({ id: undefined });
    expect(result.current).toBe(false);
    expect(auth.unsubscribe).toHaveBeenCalledTimes(1);

    hold('student-1');
    rerender({ id: 'student-1' });
    expect(result.current).toBe(false);
  });

  it('does nothing without Supabase', async () => {
    auth.configured = false;
    hold('student-1');
    const { result } = await mount();
    window.localStorage.removeItem(KEY);
    fromAnotherTab();
    expect(result.current).toBe(false);
    expect(auth.listener).toBeUndefined();
  });
});

describe('forgetEndedSession', () => {
  it('forgets the cached user once no session is left', () => {
    window.localStorage.setItem(STORAGE_KEYS.AUTH_USER, '{"username":"one"}');
    forgetEndedSession();
    expect(window.localStorage.getItem(STORAGE_KEYS.AUTH_USER)).toBeNull();
  });

  it('leaves the next student signed in, in their own tab', () => {
    hold('student-2');
    window.localStorage.setItem(STORAGE_KEYS.AUTH_USER, '{"username":"two"}');
    forgetEndedSession();
    expect(window.localStorage.getItem(STORAGE_KEYS.AUTH_USER)).toBe('{"username":"two"}');
    expect(storedSessionAccount()).toBe('student-2');
  });
});

describe('SessionEndedNotice', () => {
  it('tells the student, and offers the way back in', () => {
    const onSignIn = vi.fn();
    render(<SessionEndedNotice onSignIn={onSignIn} />);
    expect(screen.getByRole('alert').textContent).toContain("You've been signed out.");
    expect(screen.getByRole('alert').textContent).toContain('kept on this device');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });
});
