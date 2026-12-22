import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Sign-out on a shared computer: nothing that signs the previous student back in may survive it.
 * The session lives in localStorage, and supabase-js clears it only after the server accepts the
 * sign-out. An offline device never gets that answer, so the session would stay.
 */

const stopAutoRefreshMock = vi.fn();

vi.mock('../../services/supabaseClient', () => ({
  getSupabase: async () => ({ auth: { stopAutoRefresh: () => stopAutoRefreshMock() } }),
}));
vi.mock('../../services/supabaseConfig', () => ({
  isSupabaseConfigured: true,
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  fetchAllRows: vi.fn(),
}));

import { authService } from '../../services/authService';
import { STORAGE_KEYS } from '../../utils/storageUtils';

const supabaseKeys = (): string[] =>
  Object.keys(window.localStorage).filter((key) => key.startsWith('sb-'));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(
    'sb-project-auth-token',
    JSON.stringify({ access_token: 'token-1', refresh_token: 'refresh-1' })
  );
  window.localStorage.setItem('sb-project-auth-token-code-verifier', 'verifier');
  window.localStorage.setItem(STORAGE_KEYS.AUTH_USER, '{"username":"student"}');
  fetchMock = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  vi.clearAllMocks();
});

describe('sign-out on a shared computer', () => {
  it('forgets the stored session at once, so a reload straight after cannot restore it', () => {
    authService.logout();

    expect(supabaseKeys()).toEqual([]);
    expect(window.localStorage.getItem(STORAGE_KEYS.AUTH_USER)).toBeNull();
  });

  it('asks the server to end the session, with a request that finishes after the page moves on', () => {
    authService.logout();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://project.supabase.co/auth/v1/logout?scope=global');
    expect(init.keepalive).toBe(true);
    expect(init.headers.Authorization).toBe('Bearer token-1');
  });

  it('still forgets the session when the server cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    expect(() => authService.logout()).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(supabaseKeys()).toEqual([]);
  });

  it('stops this page refreshing the session it has just let go', async () => {
    authService.logout();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(stopAutoRefreshMock).toHaveBeenCalled();
  });
});
