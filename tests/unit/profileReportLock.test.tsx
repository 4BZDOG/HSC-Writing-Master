import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import type { User } from '../../types';

/**
 * The profile's "Download progress report" card carries the same Plus lock chip
 * as the report it opens (Download PDF) and the feedback's Export PDF. A free
 * student sees "Coming soon" on the card before they press it, rather than at
 * the report. Every network read is mocked; nothing here reaches Supabase.
 */

vi.mock('../../services/supabaseClient', () => ({ getSupabase: async () => null }));
vi.mock('../../services/authService', () => ({
  authService: { getCurrentUser: () => null, updateUser: vi.fn() },
}));
vi.mock('../../services/dataRightsService', () => ({
  downloadMyData: vi.fn(),
  deleteMyAccount: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../../services/entitlements', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/entitlements')>();
  return { ...actual, fetchBillingLookup: async () => ({ status: 'none' }) };
});
vi.mock('../../services/responseService', () => ({
  fetchMyAttemptHistory: () => Promise.resolve([]),
}));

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
      markShareMean: 0.9,
      markShareCount: 12,
      streakDays: 5,
      lastActive: Date.now(),
    },
    ...overrides,
  }) as unknown as User;

const renderProfile = (user: User) =>
  render(
    <UserProfileModal
      isOpen
      onClose={() => {}}
      user={user}
      onUpdateUser={vi.fn()}
      onLogout={() => {}}
      onOpenProgressReport={() => {}}
    />
  );

afterEach(cleanup);

describe('the profile’s progress report card', () => {
  it('carries the Plus chip for a free student, as the report does', () => {
    renderProfile(makeUser());

    const card = screen.getByRole('button', { name: /download progress report/i });
    expect(card.textContent).toMatch(/coming soon/i);
  });
});
