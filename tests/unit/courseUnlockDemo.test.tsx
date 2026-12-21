import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { User } from '../../types';

/**
 * Course unlocks on the test site (services/courseUnlockDemo.ts, projectDocs/course-unlocks.md
 * "Test site"). With VITE_COURSE_UNLOCKS_DEMO=true and no Supabase, the policy reads its knobs
 * from this browser, the dialog runs a test checkout that charges nothing, and the panel can
 * grant, revoke, refund and expire unlocks. With the flag unset none of it is reachable.
 */

const getSupabaseMock = vi.fn();
vi.mock('../../services/supabaseClient', () => ({
  getSupabase: (...args: unknown[]) => getSupabaseMock(...args),
}));

import {
  activeDemoUnlocks,
  courseUnlocksDemoMode,
  expireDemoUnlockNow,
  getDemoState,
  grantDemoUnlock,
  recordDemoPurchase,
  refundDemoPurchase,
  resetDemoCacheForTests,
  resetDemoState,
  revokeDemoUnlock,
  setDemoCatalogueFree,
  setDemoPlanOverride,
  updateDemoSettings,
} from '../../services/courseUnlockDemo';
import {
  COURSE_UNLOCK_CODE,
  clearOwnedCourseUnlocks,
  courseAccessReason,
  courseUnlocksEnabled,
  courseUnlocksTestSite,
  getOwnedCourseUnlocks,
  loadCourseCatalogue,
  loadOwnedCourseUnlocks,
  startCourseUnlockCheckout,
} from '../../services/courseAccess';
import { loadUnlockAdminSnapshot } from '../../services/courseUnlockAdminService';
import CourseUnlockModal from '../../components/CourseUnlockModal';
import CourseUnlocksPanel from '../../components/CourseUnlocksPanel';

const account = (username: string, role: User['role']): User =>
  ({ username, role, displayName: username, preferences: {}, stats: {} }) as unknown as User;

const student = account('user', 'user');
const teacher = account('teacher', 'teacher');
const admin = account('admin', 'admin');
const none = new Set<string>();

const onTestSite = () => {
  vi.stubEnv('VITE_COURSE_UNLOCKS_ENABLED', 'true');
  vi.stubEnv('VITE_COURSE_UNLOCKS_DEMO', 'true');
};

beforeEach(() => {
  vi.unstubAllEnvs();
  window.localStorage.clear();
  resetDemoCacheForTests();
  clearOwnedCourseUnlocks();
  getSupabaseMock.mockReset();
  getSupabaseMock.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  clearOwnedCourseUnlocks();
  window.location.hash = '';
});

describe('test-site mode is only on when asked for', () => {
  it('is off with the flag unset, and the test site button stays hidden', () => {
    vi.stubEnv('VITE_COURSE_UNLOCKS_ENABLED', 'true');
    expect(courseUnlocksDemoMode()).toBe(false);
    expect(courseUnlocksTestSite()).toBe(false);
  });

  it('is on with both flags and no Supabase', () => {
    onTestSite();
    expect(courseUnlocksDemoMode()).toBe(true);
    expect(courseUnlocksTestSite()).toBe(true);
    expect(courseUnlocksEnabled()).toBe(true);
  });

  it('honours the per-browser switch, while the panel stays reachable to turn it back on', () => {
    onTestSite();
    updateDemoSettings({ enabled: false });
    expect(courseUnlocksEnabled()).toBe(false);
    expect(courseUnlocksTestSite()).toBe(true);
    expect(courseAccessReason('c1', student, none)).toBe('disabled');
  });
});

describe('the policy reads the test site settings', () => {
  beforeEach(onTestSite);

  it('locks a course for a student, never for staff, and includes the School plan', () => {
    expect(courseAccessReason('c1', student, none)).toBe('locked');
    expect(courseAccessReason('c1', teacher, none)).toBe('staff');
    expect(courseAccessReason('c1', admin, none)).toBe('staff');
    expect(courseAccessReason('c1', account('s2', 'user'), none)).toBe('locked');
  });

  it('uses a plan override for the course check only', () => {
    setDemoPlanOverride('user', 'school');
    expect(courseAccessReason('c1', student, none)).toBe('included-plan');
    updateDemoSettings({ includedPlans: [] });
    expect(courseAccessReason('c1', student, none)).toBe('locked');
  });

  it('opens a course on the free list and a course the catalogue marks free', async () => {
    updateDemoSettings({ freeCourses: ['c-free'] });
    expect(courseAccessReason('c-free', student, none)).toBe('free-course');

    setDemoCatalogueFree('c-cat', true);
    await loadCourseCatalogue();
    expect(courseAccessReason('c-cat', student, none)).toBe('catalogue-free');
  });
});

describe('the unlock rows', () => {
  beforeEach(onTestSite);

  it('a test purchase opens the course for that account alone, for the set length', async () => {
    updateDemoSettings({ durationDays: 30 });
    const row = recordDemoPurchase('user', 'c1');
    expect(row.source).toBe('purchase');
    expect(row.sessionId).toMatch(/^cs_test_/);
    const days = (Date.parse(String(row.expiresAt)) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    await loadOwnedCourseUnlocks('user');
    expect(getOwnedCourseUnlocks().has('c1')).toBe(true);
    expect(courseAccessReason('c1', student, getOwnedCourseUnlocks())).toBe('owned');
    expect(activeDemoUnlocks('parent').has('c1')).toBe(false);
  });

  it('a refund, a revoke and an expiry each close the course again', () => {
    const bought = recordDemoPurchase('user', 'c1');
    refundDemoPurchase(bought.id);
    expect(activeDemoUnlocks('user').has('c1')).toBe(false);
    expect(getDemoState().rows[0]).toMatchObject({ refunded: true });

    grantDemoUnlock('user', 'c2', null);
    expect(activeDemoUnlocks('user').has('c2')).toBe(true);
    revokeDemoUnlock('user', 'c2');
    expect(activeDemoUnlocks('user').has('c2')).toBe(false);

    const granted = grantDemoUnlock('user', 'c3', null);
    expireDemoUnlockNow(granted.id);
    expect(activeDemoUnlocks('user').has('c3')).toBe(false);
  });

  it('the admin view shows each row with its status, newest first', async () => {
    const bought = recordDemoPurchase('user', 'c1');
    refundDemoPurchase(bought.id);
    grantDemoUnlock('teacher', 'c2', null);
    const snapshot = await loadUnlockAdminSnapshot();
    expect(snapshot.error).toBeNull();
    expect(snapshot.rows.map((r) => [r.courseId, r.status])).toEqual([
      ['c2', 'active'],
      ['c1', 'refunded'],
    ]);
  });

  it('reset puts everything back', () => {
    recordDemoPurchase('user', 'c1');
    updateDemoSettings({ priceAmount: 5, enabled: false });
    resetDemoState();
    expect(getDemoState().rows).toHaveLength(0);
    expect(getDemoState().settings).toMatchObject({ enabled: true, includedPlans: ['school'] });
  });
});

describe('the test checkout', () => {
  beforeEach(onTestSite);

  it('answers like the server would, and never with a payment link', async () => {
    expect(await startCourseUnlockCheckout('c1', student)).toMatchObject({
      url: null,
      code: COURSE_UNLOCK_CODE.testCheckout,
    });
    recordDemoPurchase('user', 'c1');
    expect(await startCourseUnlockCheckout('c1', student)).toMatchObject({ status: 409 });
    expect(await startCourseUnlockCheckout('c1', teacher)).toMatchObject({ status: 409 });
  });

  it('the dialog shows a test checkout, and completing it records the unlock', async () => {
    const showToast = vi.fn();
    const onClose = vi.fn();
    render(
      <CourseUnlockModal
        isOpen
        onClose={onClose}
        courseId="c1"
        courseName="Chemistry"
        user={student}
        showToast={showToast}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^Unlock for/ }));
    const checkout = await screen.findByTestId('course-unlock-test-checkout');
    expect(within(checkout).getByText(/Chemistry/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Complete test purchase' }));
    expect(activeDemoUnlocks('user').has('c1')).toBe(true);
    expect(onClose).toHaveBeenCalled();
    expect(window.location.hash).toBe('#/course-unlocked?course=c1');
  });

  it('cancelling the test checkout records nothing', async () => {
    const showToast = vi.fn();
    render(
      <CourseUnlockModal
        isOpen
        onClose={vi.fn()}
        courseId="c1"
        courseName="Chemistry"
        user={student}
        showToast={showToast}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^Unlock for/ }));
    await screen.findByTestId('course-unlock-test-checkout');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel checkout' }));
    expect(getDemoState().rows).toHaveLength(0);
    expect(showToast).toHaveBeenCalledWith('Checkout cancelled. Nothing was charged.', 'info');
  });
});

describe('the test panel', () => {
  beforeEach(onTestSite);

  const courses = [
    { id: 'c1', name: 'Chemistry' },
    { id: 'c2', name: 'Biology' },
  ];

  const renderPanel = (user: User = student, onRequestUnlock = vi.fn()) =>
    render(
      <CourseUnlocksPanel
        isOpen
        onClose={vi.fn()}
        user={user}
        courses={courses}
        showToast={vi.fn()}
        onRequestUnlock={onRequestUnlock}
      />
    );

  it('shows why each course is open or locked for the account being viewed', () => {
    renderPanel();
    expect(
      within(screen.getByTestId('access-row-c1')).getByText('Locked: marking needs an unlock')
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText('View as'), { target: { value: 'teacher' } });
    expect(
      within(screen.getByTestId('access-row-c1')).getByText(
        'Open: teachers and admins are never asked to unlock'
      )
    ).toBeTruthy();
  });

  it('opens the unlock dialog from a locked course for the signed-in account', () => {
    const onRequestUnlock = vi.fn();
    renderPanel(student, onRequestUnlock);
    fireEvent.click(
      within(screen.getByTestId('access-row-c2')).getByRole('button', { name: 'Try to unlock' })
    );
    expect(onRequestUnlock).toHaveBeenCalledWith('c2');
  });

  it('grants an unlock and then refunds a test purchase from the Unlocks tab', async () => {
    recordDemoPurchase('user', 'c1');
    renderPanel(admin);
    fireEvent.click(screen.getByRole('tab', { name: 'Unlocks' }));
    await waitFor(() => expect(screen.getAllByTestId('unlock-row')).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Grant' }));
    await waitFor(() => expect(screen.getAllByTestId('unlock-row')).toHaveLength(2));

    const bought = screen
      .getAllByTestId('unlock-row')
      .find((row) => within(row).queryByText('Test purchase'));
    fireEvent.click(within(bought as HTMLElement).getByRole('button', { name: 'Refund' }));
    await waitFor(() =>
      expect(
        screen.getAllByTestId('unlock-row').some((row) => within(row).queryByText('Refunded'))
      ).toBe(true)
    );
    expect(activeDemoUnlocks('user').has('c1')).toBe(false);
  });

  it('asks before revoking an unlock, and keeps it on "Keep it"', async () => {
    recordDemoPurchase('user', 'c1');
    renderPanel(admin);
    fireEvent.click(screen.getByRole('tab', { name: 'Unlocks' }));
    await waitFor(() => expect(screen.getAllByTestId('unlock-row')).toHaveLength(1));
    const row = () => screen.getAllByTestId('unlock-row')[0];

    fireEvent.click(within(row()).getByRole('button', { name: 'Revoke' }));
    fireEvent.click(within(row()).getByRole('button', { name: 'Keep it' }));
    expect(activeDemoUnlocks('user').has('c1')).toBe(true);

    fireEvent.click(within(row()).getByRole('button', { name: 'Revoke' }));
    fireEvent.click(within(row()).getByRole('button', { name: 'Yes, revoke' }));
    await waitFor(() => expect(activeDemoUnlocks('user').has('c1')).toBe(false));
  });

  it('shows each unlock as a card for phones as well as a table row', async () => {
    recordDemoPurchase('user', 'c1');
    renderPanel(admin);
    fireEvent.click(screen.getByRole('tab', { name: 'Unlocks' }));
    await waitFor(() => expect(screen.getAllByTestId('unlock-card')).toHaveLength(1));
    expect(
      within(screen.getByTestId('unlock-card')).getByText('Test purchase', { exact: false })
    ).toBeTruthy();
  });

  it('moves between tabs with the arrow keys', () => {
    renderPanel(admin);
    const access = screen.getByRole('tab', { name: 'Who can mark what' });
    access.focus();
    fireEvent.keyDown(access, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Unlocks' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Unlocks' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Settings' }).getAttribute('aria-selected')).toBe(
      'true'
    );
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Settings' }), { key: 'Home' });
    expect(
      screen.getByRole('tab', { name: 'Who can mark what' }).getAttribute('aria-selected')
    ).toBe('true');
    expect(screen.getByRole('tabpanel')).toBeTruthy();
  });

  it('marks a course free in the catalogue', async () => {
    renderPanel(admin);
    fireEvent.click(screen.getByRole('tab', { name: 'Catalogue' }));
    fireEvent.click(await screen.findByLabelText('Biology needs an unlock'));
    await waitFor(() => expect(getDemoState().catalogueFree).toContain('c2'));
  });

  it('changes the length and price of a bought unlock from Settings', () => {
    renderPanel(admin);
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    fireEvent.change(screen.getByLabelText(/How long a bought unlock lasts/), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText(/Test price/), { target: { value: '25' } });
    expect(getDemoState().settings).toMatchObject({ durationDays: null, priceAmount: 25 });
  });
});
