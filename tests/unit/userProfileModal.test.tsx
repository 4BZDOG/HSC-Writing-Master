import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import type { User } from '../../types';

/**
 * The account modal: the things it got wrong about a person's own account.
 */

vi.mock('../../services/supabaseClient', () => ({ getSupabase: async () => null }));
vi.mock('../../services/supabaseConfig', () => ({ isSupabaseConfigured: false }));

const updateUserMock = vi.fn();
vi.mock('../../services/authService', () => ({
  authService: {
    getCurrentUser: () => null,
    updateUser: (...args: unknown[]) => updateUserMock(...args),
  },
}));
vi.mock('../../services/dataRightsService', () => ({
  downloadMyData: vi.fn(),
  deleteMyAccount: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../services/entitlements', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/entitlements')>();
  return { ...actual, fetchBillingLookup: async () => ({ status: 'none' }) };
});

import UserProfileModal from '../../components/UserProfileModal';

const makeUser = (overrides: Partial<User> = {}): User =>
  ({
    username: 'student@example.com',
    displayName: 'Ada Lovelace',
    role: 'user',
    preferences: {
      theme: 'dark',
      defaultFocusMode: false,
      autoSave: true,
      highContrast: false,
      showTips: true,
    },
    stats: {
      xp: 465,
      level: 5,
      questionsAnswered: 39,
      totalWordsWritten: 2000,
      averageBand: 2.6,
      streakDays: 5,
      lastActive: Date.now(),
    },
    ...overrides,
  }) as unknown as User;

const renderModal = (props: Partial<React.ComponentProps<typeof UserProfileModal>> = {}) => {
  const onUpdateUser = props.onUpdateUser ?? vi.fn();
  const view = render(
    <UserProfileModal
      isOpen
      onClose={() => {}}
      user={makeUser()}
      onUpdateUser={onUpdateUser}
      onLogout={() => {}}
      {...props}
    />
  );
  return { ...view, onUpdateUser };
};

const openSettings = () => fireEvent.click(screen.getByRole('tab', { name: /^Settings$/ }));

beforeEach(() => updateUserMock.mockReset());
afterEach(cleanup);

describe('account deletion is disarmed when the modal closes', () => {
  it('does not come back primed, with the word already typed', async () => {
    // The confirmation was reset by the Cancel button and by nothing else. So
    // a student who armed it, typed DELETE, thought better of it and pressed
    // Close came back to an open red panel with "Delete permanently" already
    // enabled — one tap from irreversible, in a state they thought they had
    // left.
    const { rerender } = renderModal();
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: /delete my account/i }));
    fireEvent.change(screen.getByLabelText(/type delete to confirm/i), {
      target: { value: 'DELETE' },
    });
    expect(
      (screen.getByRole('button', { name: /delete permanently/i }) as HTMLButtonElement).disabled
    ).toBe(false);

    // Close, then open again.
    rerender(
      <UserProfileModal
        isOpen={false}
        onClose={() => {}}
        user={makeUser()}
        onUpdateUser={vi.fn()}
        onLogout={() => {}}
      />
    );
    rerender(
      <UserProfileModal
        isOpen
        onClose={() => {}}
        user={makeUser()}
        onUpdateUser={vi.fn()}
        onLogout={() => {}}
      />
    );
    openSettings();
    expect(screen.queryByRole('button', { name: /delete permanently/i })).toBeNull();
    expect(screen.getByRole('button', { name: /delete my account/i })).toBeTruthy();
  });
});

describe('renaming yourself', () => {
  it('is reachable as a button, not only by clicking a heading', () => {
    // It was an <h2 onClick>. No tab stop, no role, no accessible name — a
    // keyboard or screen-reader user could not rename themselves at all, and
    // nobody else could tell the name was editable.
    renderModal();
    expect(screen.getByRole('button', { name: /rename yourself/i })).toBeTruthy();
  });

  it('commits on Enter', async () => {
    const onUpdateUser = vi.fn();
    renderModal({ onUpdateUser });
    fireEvent.click(screen.getByRole('button', { name: /rename yourself/i }));
    const input = screen.getByLabelText(/your display name/i);
    fireEvent.change(input, { target: { value: 'Grace Hopper' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(onUpdateUser).toHaveBeenCalledWith(
        expect.objectContaining({ displayName: 'Grace Hopper' })
      )
    );
  });

  it('abandons on Escape and puts the real name back', () => {
    const onUpdateUser = vi.fn();
    const onClose = vi.fn();
    renderModal({ onUpdateUser, onClose });
    fireEvent.click(screen.getByRole('button', { name: /rename yourself/i }));
    const input = screen.getByLabelText(/your display name/i);
    fireEvent.change(input, { target: { value: 'Typo McTypo' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onUpdateUser).not.toHaveBeenCalled();
    // Escape cancels the rename and nothing more: the profile stays open, and
    // the window-level Escape that closes it never sees this press.
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/your display name/i)).toBeNull();
    expect(screen.getByRole('button', { name: /rename yourself/i }).textContent).toContain(
      'Ada Lovelace'
    );
  });

  it('refuses to leave the account without a name', () => {
    const onUpdateUser = vi.fn();
    renderModal({ onUpdateUser });
    fireEvent.click(screen.getByRole('button', { name: /rename yourself/i }));
    fireEvent.change(screen.getByLabelText(/your display name/i), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /save your name/i }));
    expect(onUpdateUser).not.toHaveBeenCalled();
  });

  it('saves ONLY the name', () => {
    // The tick used to call the settings save, which wrote the whole draft
    // preferences object with it.
    const onUpdateUser = vi.fn();
    renderModal({ onUpdateUser });
    fireEvent.click(screen.getByRole('button', { name: /rename yourself/i }));
    fireEvent.change(screen.getByLabelText(/your display name/i), { target: { value: 'Grace' } });
    fireEvent.click(screen.getByRole('button', { name: /save your name/i }));
    const written = onUpdateUser.mock.calls[0][0] as User;
    expect(written.displayName).toBe('Grace');
    expect(written.preferences).toEqual(makeUser().preferences);
  });
});

describe('preference switches', () => {
  it('apply immediately, with no Save button to forget', () => {
    // They used to edit a draft that Close, Escape and a backdrop click all
    // discarded without a word — and Theme and High Contrast, whose whole
    // point is to change how the app looks, showed nothing until committed.
    const onUpdateUser = vi.fn();
    renderModal({ onUpdateUser });
    openSettings();
    fireEvent.click(screen.getByRole('switch', { name: /high contrast/i }));
    expect(onUpdateUser).toHaveBeenCalledWith(
      expect.objectContaining({ preferences: expect.objectContaining({ highContrast: true }) })
    );
    expect(updateUserMock).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /save settings/i })).toBeNull();
  });

  it('announce what they are and whether they are on', () => {
    renderModal();
    openSettings();
    expect(
      screen
        .getByRole('switch', { name: /open questions in focus mode/i })
        .getAttribute('aria-checked')
    ).toBe('false');
    expect(
      screen.getByRole('switch', { name: /high contrast/i }).getAttribute('aria-checked')
    ).toBe('false');
  });

  /**
   * Auto-Save did nothing — drafts save as you type whatever it said — so a
   * student who switched it off believed their work was no longer being kept.
   */
  it('offers no switch for a setting the app does not honour', () => {
    renderModal();
    openSettings();
    expect(screen.queryByRole('switch', { name: /auto-save/i })).toBeNull();
  });

  /**
   * The drawn track is 32px tall; the control is 44px, so a thumb on a phone lands
   * on the switch and not on the gap beside it.
   */
  it('keeps every switch a 44px target, with the drawn track inside it', () => {
    renderModal();
    openSettings();
    for (const sw of screen.getAllByRole('switch')) {
      expect(sw.className.split(/\s+/)).toEqual(expect.arrayContaining(['h-11', 'w-14']));
    }
  });
});

describe('the data panel on a phone', () => {
  it('sets the delete confirmation at 16px, so iOS does not zoom on focus', () => {
    renderModal();
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: /delete my account/i }));
    const input = document.getElementById('delete-confirm') as HTMLInputElement;
    expect(input).toBeTruthy();
    const classes = input.className.split(/\s+/);
    expect(classes).toContain('text-base');
    expect(classes).toContain('sm:text-sm');
    expect(classes).not.toContain('text-sm');
  });
});

describe('what the header says', () => {
  it('names the role in English, not by its database value', () => {
    renderModal();
    expect(screen.getByText('Student')).toBeTruthy();
    expect(screen.queryByText('user')).toBeNull();
  });

  it('states the level once, and measures progress through it', () => {
    // 465 XP is Level 5 with 65 of the next 100 earned. The old meter read
    // "9%" — lifetime XP over `level * 1000` — while the badge said 5.
    renderModal();
    expect(screen.getByText(/65\/100 XP to Level 6/i)).toBeTruthy();
    expect(screen.queryByText(/9%/)).toBeNull();
  });
});

describe('the average on the stats tab', () => {
  it('shows the share of the marks on offer once the profile keeps it', () => {
    const user = makeUser();
    renderModal({
      user: { ...user, stats: { ...user.stats, markShareMean: 0.9, markShareCount: 12 } },
    });
    expect(screen.getByText('90%')).toBeTruthy();
    expect(screen.getByText('Avg mark')).toBeTruthy();
    expect(screen.queryByText('Avg band')).toBeNull();
    expect(screen.getByText(/earning 90% of the marks on offer/)).toBeTruthy();
  });

  it('keeps the band average for a profile that predates it', () => {
    renderModal();
    expect(screen.getByText('Avg band')).toBeTruthy();
  });
});

describe('the scroll edge of the body', () => {
  it('says there is more below while the content overflows, and stops once it is reached', () => {
    renderModal();
    const dialog = screen.getByRole('dialog', { name: 'Your profile' });
    const body = dialog.querySelector('.overflow-y-auto') as HTMLElement;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 500 });
    Object.defineProperty(body, 'scrollTop', { configurable: true, writable: true, value: 0 });
    fireEvent.scroll(body);
    expect(document.querySelector('[data-scroll-cue="below"]')).toBeTruthy();
    expect(document.querySelector('[data-scroll-cue="above"]')).toBeNull();

    body.scrollTop = 700;
    fireEvent.scroll(body);
    expect(document.querySelector('[data-scroll-cue="below"]')).toBeNull();
    expect(document.querySelector('[data-scroll-cue="above"]')).toBeTruthy();
  });
});

describe('a guest session', () => {
  it('is cleared from this browser, never described as a deleted account', () => {
    renderModal({ user: makeUser({ role: 'guest' }) as User });
    openSettings();
    expect(screen.queryByRole('button', { name: /delete my account/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /clear guest session/i }));
    expect(screen.getByText(/clears your guest session/i)).toBeTruthy();
    expect(screen.queryByText(/your responses and all your progress/i)).toBeNull();
    expect(screen.queryByText(/cancelled straight away/i)).toBeNull();
    expect(screen.getByRole('button', { name: /^clear session$/i })).toBeTruthy();
  });
});

describe('a student with nothing marked yet', () => {
  it('is told what will appear and how to start, not shown an empty chart or a mock-mode note', () => {
    const base = makeUser();
    renderModal({
      user: {
        ...base,
        stats: { ...base.stats, questionsAnswered: 0, averageBand: 0, streakDays: 0, xp: 0 },
      } as User,
    });
    expect(screen.getByText(/Nothing has been marked yet/)).toBeTruthy();
    expect(screen.getByText(/Your progress charts start here/)).toBeTruthy();
    expect(screen.queryByText(/Band history is kept/)).toBeNull();
  });
});

describe('the profile while it is being renamed', () => {
  it('keeps a typed name when a preference changes under it', () => {
    // A switch hands back a new `user` object. The name field used to re-read the
    // account on every new object, so the rename it was in the middle of vanished.
    const { rerender } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: /rename yourself/i }));
    fireEvent.change(screen.getByLabelText(/your display name/i), {
      target: { value: 'Grace' },
    });
    const base = makeUser();
    rerender(
      <UserProfileModal
        isOpen
        onClose={() => {}}
        user={makeUser({ preferences: { ...base.preferences, highContrast: true } }) as User}
        onUpdateUser={() => {}}
        onLogout={() => {}}
      />
    );
    expect((screen.getByLabelText(/your display name/i) as HTMLInputElement).value).toBe('Grace');
  });

  it('still takes a new name from the account when the name itself changes', () => {
    const { rerender } = renderModal();
    rerender(
      <UserProfileModal
        isOpen
        onClose={() => {}}
        user={makeUser({ displayName: 'Grace Hopper' }) as User}
        onUpdateUser={() => {}}
        onLogout={() => {}}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /rename yourself/i }));
    expect((screen.getByLabelText(/your display name/i) as HTMLInputElement).value).toBe(
      'Grace Hopper'
    );
  });
});

describe('achievement progress', () => {
  it('reads a fractional band to one decimal, rounded down, and never as reached', () => {
    // 4.96 must read 4.9 of 5, not 5.0, and it must not count as unlocked.
    const base = makeUser();
    renderModal({
      user: { ...base, stats: { ...base.stats, averageBand: 4.96 } } as User,
    });
    fireEvent.click(screen.getByRole('tab', { name: /^Achievements/ }));
    expect(screen.getByText('4.9/5')).toBeTruthy();
    // Four of the eight unlock on these figures; High Achiever is not one of them.
    expect(screen.getAllByText('Unlocked')).toHaveLength(4);
    expect(screen.queryByText(/5\.0\/5/)).toBeNull();
  });
});

describe('the profile tabs', () => {
  it('are tabs, with the selected one named by aria-selected', () => {
    renderModal();
    const stats = screen.getByRole('tab', { name: /^Stats$/ });
    expect(stats.getAttribute('aria-selected')).toBe('true');
    openSettings();
    expect(screen.getByRole('tab', { name: /^Settings$/ }).getAttribute('aria-selected')).toBe(
      'true'
    );
    expect(stats.getAttribute('aria-selected')).toBe('false');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
      'profile-tab-settings'
    );
  });
});

describe('the delete button while it is disabled', () => {
  it('does not take the hover colour, so it never looks armed before DELETE is typed', () => {
    // The hover colour was not gated on the button being enabled, so with the
    // pointer over it the disabled button turned red and read as ready to fire.
    renderModal();
    openSettings();
    fireEvent.click(screen.getByRole('button', { name: /delete my account/i }));
    const remove = screen.getByRole('button', { name: /delete permanently/i });
    expect((remove as HTMLButtonElement).disabled).toBe(true);
    expect(remove.className).toContain('enabled:hover:bg-red-600');
    expect(remove.className).not.toMatch(/(^|\s)can-hover:hover:bg-red-600(\s|$)/);
  });
});
