import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The sign-up form as a user meets it.
 *
 * The service tests prove `signUp` behaves; these prove the screen actually
 * reaches it — that "Create one" exists, that the extra fields appear, that a
 * mismatch is caught before a network call, and that the confirmation state
 * replaces the form rather than sitting beside it (a form left on screen after
 * a successful signup invites a second submit, which fails as "already
 * registered" and reads like the first one broke).
 */

const signUpMock = vi.fn();
const loginMock = vi.fn();

vi.mock('../../services/supabaseClient', () => ({ getSupabase: async () => ({}) }));
vi.mock('../../services/supabaseConfig', () => ({
  isSupabaseConfigured: true,
  fetchAllRows: vi.fn(),
}));

vi.mock('../../services/authService', () => ({
  isDemoAuthEnabled: () => false,
  authService: {
    signUp: (...args: unknown[]) => signUpMock(...args),
    login: (...args: unknown[]) => loginMock(...args),
    loginAsGuest: vi.fn(),
    loginWithOAuth: vi.fn(),
  },
}));

import LoginPage from '../../components/LoginPage';
import { keepGuestDraft } from '../../utils/guestDraft';

const onLogin = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

const openSignUp = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: /create one/i }));
};

describe('LoginPage from a guest response', () => {
  it('says the response is kept, on sign-in and on sign-up, without showing it', async () => {
    keepGuestDraft({ promptId: 'q1', text: 'Private guest words.' });
    const user = userEvent.setup();
    render(<LoginPage onLogin={onLogin} />);
    expect(screen.getByTestId('guest-draft-waiting').textContent).toContain('(3 words) is kept');
    await openSignUp(user);
    expect(screen.getByTestId('guest-draft-waiting')).toBeTruthy();
    expect(screen.queryByText(/Private guest words/)).toBeNull();
  });

  it('says nothing when no guest response is waiting', () => {
    render(<LoginPage onLogin={onLogin} />);
    expect(screen.queryByTestId('guest-draft-waiting')).toBeNull();
  });
});

describe('LoginPage sign-up', () => {
  it('offers a way to create an account', () => {
    render(<LoginPage onLogin={onLogin} />);
    expect(screen.getByRole('button', { name: /create one/i })).toBeTruthy();
  });

  it('moves focus to the sign-up heading on switching', async () => {
    // Swapping the form's fields under someone's cursor used to be silent to a
    // screen reader: "Create one" was pressed and nothing said what was there.
    const user = userEvent.setup();
    render(<LoginPage onLogin={onLogin} />);
    await openSignUp(user);

    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: /create your HSC Writing Master account/i })
    );
  });

  it('reveals the sign-up fields on switching', async () => {
    const user = userEvent.setup();
    render(<LoginPage onLogin={onLogin} />);

    expect(screen.queryByLabelText(/confirm password/i)).toBeNull();
    await openSignUp(user);

    expect(screen.getByLabelText(/confirm password/i)).toBeTruthy();
    expect(screen.getByLabelText(/full name/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /create student account/i })).toBeTruthy();
  });

  it('asks a password manager for a NEW password, not the saved one', async () => {
    const user = userEvent.setup();
    render(<LoginPage onLogin={onLogin} />);
    await openSignUp(user);
    expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('new-password');
    expect(screen.getByLabelText(/confirm password/i).getAttribute('autocomplete')).toBe(
      'new-password'
    );
  });

  it('catches a password mismatch without calling the service', async () => {
    const user = userEvent.setup();
    render(<LoginPage onLogin={onLogin} />);
    await openSignUp(user);

    await user.type(screen.getByLabelText('Email'), 'student@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-horse');
    await user.type(screen.getByLabelText(/confirm password/i), 'different-horse');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    expect(await screen.findByText(/do not match/i)).toBeTruthy();
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it('submits a valid form and logs an active account straight in', async () => {
    const user = userEvent.setup();
    const newUser = { username: 'student', role: 'user' };
    signUpMock.mockResolvedValue({ status: 'active', user: newUser });
    render(<LoginPage onLogin={onLogin} />);
    await openSignUp(user);

    await user.type(screen.getByLabelText('Email'), 'student@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-horse');
    await user.type(screen.getByLabelText(/confirm password/i), 'correct-horse');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    await waitFor(() => expect(onLogin).toHaveBeenCalledWith(newUser));
  });

  it('replaces the form with the confirmation notice, naming the address', async () => {
    const user = userEvent.setup();
    signUpMock.mockResolvedValue({
      status: 'confirmation-required',
      email: 'student@example.com',
    });
    render(<LoginPage onLogin={onLogin} />);
    await openSignUp(user);

    await user.type(screen.getByLabelText('Email'), 'student@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-horse');
    await user.type(screen.getByLabelText(/confirm password/i), 'correct-horse');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    expect(await screen.findByTestId('signup-confirmation')).toBeTruthy();
    expect(screen.getByText(/student@example\.com/)).toBeTruthy();
    // The form is gone, so there is nothing to submit a second time.
    expect(screen.queryByRole('button', { name: /create student account/i })).toBeNull();
    // And nobody is logged in — the account is inert until the link is clicked.
    expect(onLogin).not.toHaveBeenCalled();
  });

  it('shows the service message when the address is already taken', async () => {
    const user = userEvent.setup();
    signUpMock.mockRejectedValue(
      new Error('An account already exists for that email address. Sign in instead.')
    );
    render(<LoginPage onLogin={onLogin} />);
    await openSignUp(user);

    await user.type(screen.getByLabelText('Email'), 'taken@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-horse');
    await user.type(screen.getByLabelText(/confirm password/i), 'correct-horse');
    await user.click(screen.getByRole('button', { name: /create student account/i }));

    expect(await screen.findByText(/already exists/i)).toBeTruthy();
    // Still on the form, so they can correct it.
    expect(screen.getByRole('button', { name: /create student account/i })).toBeTruthy();
  });

  it('clears the typed password when switching back to sign in', async () => {
    const user = userEvent.setup();
    render(<LoginPage onLogin={onLogin} />);
    await openSignUp(user);
    await user.type(screen.getByLabelText('Password'), 'correct-horse');

    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
    expect(screen.queryByLabelText(/confirm password/i)).toBeNull();
  });

  it('still signs in normally — sign-up has not displaced the primary path', async () => {
    const user = userEvent.setup();
    const existing = { username: 'someone', role: 'user' };
    loginMock.mockResolvedValue(existing);
    render(<LoginPage onLogin={onLogin} />);

    await user.type(screen.getByLabelText('Email'), 'someone@example.com');
    await user.type(screen.getByLabelText('Password'), 'hunter2');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => expect(onLogin).toHaveBeenCalledWith(existing));
    expect(signUpMock).not.toHaveBeenCalled();
  });
});
