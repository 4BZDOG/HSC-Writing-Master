import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { User } from '../../types';
import CourseUnlocksPanel from '../../components/CourseUnlocksPanel';
import * as adminService from '../../services/courseUnlockAdminService';

/**
 * The Course unlocks panel as a real deployment sees it, with rows from the
 * database. courseUnlockDemo.test.tsx covers the test site's own version.
 */

vi.mock('../../services/courseUnlockAdminService', async (importOriginal) => ({
  ...(await importOriginal<typeof adminService>()),
  loadUnlockAdminSnapshot: vi.fn(),
  grantCourseUnlock: vi.fn(),
  revokeCourseUnlock: vi.fn(),
}));

const admin = { username: 'boss', role: 'admin', preferences: {}, stats: {} } as unknown as User;
const courses = [
  { id: 'bio', name: 'Biology' },
  { id: 'phys', name: 'Physics' },
];

const rows = Array.from({ length: 14 }, (_, i) => ({
  id: `u${i}`,
  accountId: `id${i}`,
  accountLabel: i === 12 ? 'Chen Wei' : `student${i}`,
  accountUsername: i === 12 ? 'demo.chen' : undefined,
  courseId: i % 2 ? 'phys' : 'bio',
  source: 'purchase' as const,
  grantedAt: '2026-12-01T00:00:00Z',
  expiresAt: null,
  status: i === 13 ? ('revoked' as const) : ('active' as const),
}));

const showToast = vi.fn();

const openUnlocks = async () => {
  render(
    <CourseUnlocksPanel
      isOpen
      onClose={vi.fn()}
      user={admin}
      courses={courses}
      showToast={showToast}
      onRequestUnlock={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Unlocks' }));
  await waitFor(() => expect(screen.getAllByTestId('unlock-row')).toHaveLength(14));
};

beforeEach(() => {
  vi.mocked(adminService.loadUnlockAdminSnapshot).mockResolvedValue({
    rows,
    catalogueFree: [],
    error: null,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Course unlocks on a live site', () => {
  it('filters the unlocks by name, username, course or status', async () => {
    await openUnlocks();
    const filter = screen.getByLabelText('Filter by account, course or status');
    const type = (value: string) => fireEvent.change(filter, { target: { value } });

    type('demo.chen');
    expect(screen.getAllByTestId('unlock-row')).toHaveLength(1);
    expect(screen.getByTestId('unlock-row').textContent).toContain('Chen Wei');
    type('biology');
    expect(screen.getAllByTestId('unlock-row')).toHaveLength(7);
    type('revoked');
    expect(screen.getAllByTestId('unlock-row')).toHaveLength(1);
    type('zzz');
    expect(screen.getByText('None of the newest unlocks match that.')).toBeTruthy();
  });

  it('keeps the rows when a refresh fails, and says they are old', async () => {
    await openUnlocks();
    vi.mocked(adminService.loadUnlockAdminSnapshot).mockResolvedValue({
      rows: [],
      catalogueFree: [],
      error: 'The course unlocks could not be read.',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'from before the last refresh'
    );
    expect(screen.getAllByTestId('unlock-row')).toHaveLength(14);
  });

  it('gives the buttons back when an action fails outright', async () => {
    await openUnlocks();
    vi.mocked(adminService.grantCourseUnlock).mockRejectedValue(new Error('connection lost'));
    const grant = screen.getByRole('button', { name: 'Grant' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'demo.chen' } });
    fireEvent.click(grant);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('connection lost', 'error'));
    await waitFor(() => expect(grant.disabled).toBe(false));
  });

  it('moves focus to the button that replaces Revoke, and back', async () => {
    await openUnlocks();
    const row = screen.getAllByTestId('unlock-row')[0];
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Keep it'));
    fireEvent.click(within(row).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Revoke'));
    expect(adminService.revokeCourseUnlock).not.toHaveBeenCalled();
  });
});
