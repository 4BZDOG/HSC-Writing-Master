import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useResultSave } from '../../hooks/useResultSave';
import { persistResponse, type MarkedAttempt } from '../../services/responseService';
import { syncAttempt, resumeAttempts, discardAttempts } from '../../services/attemptQueue';

const rows = new Map<string, MarkedAttempt>();
const open = vi.fn(async () => ({
  put: async (_: string, row: MarkedAttempt) => rows.set(row.id, row),
  delete: async (_: string, id: string) => rows.delete(id),
  getAllFromIndex: async (_: string, index: string, owner: string) =>
    [...rows.values()].filter((r) => index === 'owner' && r.owner === owner),
  close: vi.fn(),
}));
vi.mock('idb', () => ({ openDB: () => open() }));
vi.mock('../../services/responseService', () => ({ persistResponse: vi.fn() }));
const attempt = {
  id: 'attempt',
  owner: 'A',
  promptAppId: 'p',
  totalMarks: 6,
  at: '2026-12-14T00:00:00Z',
  draft: 'text',
  wordCount: 1,
  result: { overallMark: 5, overallBand: 4 },
} as MarkedAttempt;
beforeEach(() => {
  rows.clear();
  vi.clearAllMocks();
});

it('Pages waits for storage, reports failure and retries locally', async () => {
  const { result } = renderHook(() => useResultSave());
  let finish!: (ok: boolean) => void;
  const local = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    )
    .mockResolvedValue(true);
  act(() => result.current.track(attempt, local, true));
  expect(result.current.save?.state).toBe('saving');
  await act(async () => finish(false));
  expect(result.current.save?.state).toBe('failed');
  await act(async () => {
    await result.current.save?.retry?.();
  });
  expect(result.current.save?.state).toBe('local');
  expect(open).not.toHaveBeenCalled();
  expect(persistResponse).not.toHaveBeenCalled();
});

it('resumes only the signed-in account and removes confirmed attempts', async () => {
  vi.mocked(persistResponse).mockResolvedValueOnce(false).mockResolvedValue(true);
  expect(await syncAttempt(attempt)).toBe('queued');
  expect(rows.size).toBe(1);
  await resumeAttempts('B', vi.fn());
  expect(persistResponse).toHaveBeenCalledTimes(1);
  const report = vi.fn();
  await resumeAttempts('A', report);
  expect(report).toHaveBeenCalledWith(attempt.id, 'synced');
  expect(rows.size).toBe(0);
  expect(persistResponse).toHaveBeenLastCalledWith(attempt);
});
it('reports a failed save when neither local storage nor the account confirms', async () => {
  open.mockRejectedValueOnce(new Error('storage full'));
  vi.mocked(persistResponse).mockResolvedValueOnce(false);
  expect(await syncAttempt(attempt)).toBe('failed');
});
it('replays once when connectivity returns and updates the current indicator', async () => {
  vi.mocked(persistResponse).mockResolvedValueOnce(false).mockResolvedValue(true);
  const { result, unmount } = renderHook(() => useResultSave('A'));
  await act(async () => {});
  act(() => result.current.track(attempt, vi.fn(), true));
  await waitFor(() => expect(result.current.save?.state).toBe('queued'));
  window.dispatchEvent(new Event('online'));
  await waitFor(() => expect(result.current.save?.state).toBe('synced'));
  expect(persistResponse).toHaveBeenCalledTimes(2);
  unmount();
});

it('deletes only the removed account’s pending answers', async () => {
  rows.set(attempt.id, attempt);
  rows.set('other', { ...attempt, id: 'other', owner: 'B' });
  await discardAttempts('A');
  expect([...rows.keys()]).toEqual(['other']);
});
