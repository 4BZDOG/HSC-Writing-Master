import { beforeEach, expect, it, vi } from 'vitest';
import { syncAttempt } from '../../services/attemptQueue';
import { persistResponse, type MarkedAttempt } from '../../services/responseService';
import { shareMarkedWork } from '../../services/studentSharingService';

/**
 * A marked answer is shared with the library only once it has been saved, so
 * the server can find it. A failed save shares nothing.
 */

vi.mock('idb', () => ({
  openDB: async () => ({
    put: async () => undefined,
    delete: async () => undefined,
    close: () => undefined,
  }),
}));
vi.mock('../../services/responseService', () => ({ persistResponse: vi.fn() }));
vi.mock('../../services/studentSharingService', () => ({ shareMarkedWork: vi.fn() }));

const share = { authorship: 'human' as const, improved: { text: 'Better.', mark: 16, band: 5 } };
const attempt = {
  id: 'attempt-1',
  owner: 'student-1',
  promptAppId: 'prompt-1',
  totalMarks: 20,
  at: '2026-12-29T10:00:00.000Z',
  draft: 'My answer.',
  wordCount: 2,
  result: { overallMark: 14, overallBand: 5 },
  shareAs: share,
} as unknown as MarkedAttempt;

beforeEach(() => {
  vi.clearAllMocks();
});

it('shares what was marked once the answer is saved', async () => {
  vi.mocked(persistResponse).mockResolvedValue(true);
  await expect(syncAttempt(attempt)).resolves.toBe('synced');
  expect(shareMarkedWork).toHaveBeenCalledWith('prompt-1', share);
});

it('shares nothing when the save failed', async () => {
  vi.mocked(persistResponse).mockResolvedValue(false);
  await syncAttempt(attempt);
  expect(shareMarkedWork).not.toHaveBeenCalled();
});

it('shares nothing for an attempt that carries no share (teachers, guests)', async () => {
  vi.mocked(persistResponse).mockResolvedValue(true);
  await syncAttempt({ ...attempt, shareAs: undefined } as MarkedAttempt);
  expect(shareMarkedWork).not.toHaveBeenCalled();
});
