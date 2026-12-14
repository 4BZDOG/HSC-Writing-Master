import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { Course } from '../../types';

/**
 * The debounced auto-save (hooks/useSyllabusData.ts) reports a StorageStatus.
 * When a save fails ('Error') the header shows a passive badge — easy to miss
 * while typing — so the hook also raises an active toast on the transition
 * into failure, and a recovery toast when saving starts working again. Both
 * are guarded (a ref) so they fire once per transition, not on every 1s tick
 * while storage stays broken.
 */

vi.mock('../../utils/storageUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/storageUtils')>();
  return {
    ...actual,
    loadCoursesFromDB: vi.fn(),
    saveCoursesToDB: vi.fn(),
    // The hook saves through saveCoursesMerged; it delegates to the saveCoursesToDB mock below, so
    // every assertion on saveCoursesToDB still reads the writes the hook made.
    saveCoursesMerged: vi.fn(),
    fetchLibrary: vi.fn().mockResolvedValue([]),
    safeGetItem: vi.fn(() => actual.DATA_VERSION),
    safeSetItem: vi.fn(),
    createBackup: vi.fn().mockResolvedValue(true),
    saveToLibrary: vi.fn(),
    deleteFromLibrary: vi.fn(),
  };
});

vi.mock('../../services/curriculumService', () => ({
  fetchRemoteCourses: vi.fn(),
  isCurriculumRemote: vi.fn(() => false),
}));

import { useSyllabusData } from '../../hooks/useSyllabusData';
import {
  loadCoursesFromDB,
  saveCoursesToDB as saveCoursesToDBImport,
  saveCoursesMerged as saveCoursesMergedImport,
  createBackup as createBackupImport,
} from '../../utils/storageUtils';

const saveCoursesToDB = saveCoursesToDBImport as unknown as ReturnType<typeof vi.fn>;
const saveCoursesMerged = saveCoursesMergedImport as unknown as ReturnType<typeof vi.fn>;
const createBackup = createBackupImport as unknown as ReturnType<typeof vi.fn>;

const baseCourse = (): Course => ({
  id: 'course-1',
  name: 'Software Engineering',
  outcomes: [],
  topics: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  saveCoursesMerged.mockImplementation(async (courses: Course[]) => ({
    status: await (saveCoursesToDB as unknown as (c: Course[]) => Promise<string>)(courses),
    rev: null,
    merged: courses,
    adopted: new Map(),
  }));
  createBackup.mockResolvedValue(true);
  (loadCoursesFromDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: [baseCourse()],
    source: 'IndexedDB',
  });
});

describe('useSyllabusData — auto-save failure surfacing', () => {
  it('confirms a marked library write only after storage succeeds and retries without replaying the edit', async () => {
    const { result } = renderHook(() => useSyllabusData({ showToast: vi.fn() }));
    await waitFor(() => expect(result.current.isReady).toBe(true));
    saveCoursesToDB.mockResolvedValue('Error');
    const edit = vi.fn((courses: Course[]) => {
      courses[0].name = 'Marked';
    });
    await act(async () => {
      expect(await result.current.persistNow(edit)).toBe(false);
    });
    saveCoursesToDB.mockResolvedValue('IndexedDB');
    await act(async () => {
      expect(await result.current.persistNow()).toBe(true);
    });
    expect(edit).toHaveBeenCalledTimes(1);
    expect(result.current.courses[0].name).toBe('Marked');
  });

  it('raises an error toast once when a save fails, then a recovery toast when it succeeds again', async () => {
    const showToast = vi.fn();
    saveCoursesToDB.mockResolvedValue('Error');

    const { result } = renderHook(() => useSyllabusData({ showToast }));
    await waitFor(() => expect(result.current.isReady).toBe(true));

    // A change kicks off the debounced save (1s), which fails.
    act(() => {
      result.current.handleCreateTopic('course-1', 'A New Topic');
    });

    await waitFor(
      () => expect(showToast).toHaveBeenCalledWith(expect.stringContaining('not saving'), 'error'),
      { timeout: 4000 }
    );
    const errorCalls = showToast.mock.calls.filter(([, type]) => type === 'error').length;

    // A second failing change must NOT re-toast — the ref guards it.
    act(() => {
      result.current.handleCreateTopic('course-1', 'Another Topic');
    });
    await new Promise((r) => setTimeout(r, 1500));
    expect(showToast.mock.calls.filter(([, type]) => type === 'error').length).toBe(errorCalls);

    // Storage recovers; the next change surfaces a recovery toast.
    saveCoursesToDB.mockResolvedValue('IndexedDB');
    act(() => {
      result.current.handleCreateTopic('course-1', 'Third Topic');
    });

    await waitFor(
      () => expect(showToast).toHaveBeenCalledWith(expect.stringContaining('recovered'), 'success'),
      { timeout: 4000 }
    );
  });

  it('does not toast about saving while storage is healthy', async () => {
    const showToast = vi.fn();
    saveCoursesToDB.mockResolvedValue('IndexedDB');

    const { result } = renderHook(() => useSyllabusData({ showToast }));
    await waitFor(() => expect(result.current.isReady).toBe(true));

    act(() => {
      result.current.handleCreateTopic('course-1', 'A New Topic');
    });
    await new Promise((r) => setTimeout(r, 1500));

    expect(showToast).not.toHaveBeenCalledWith(expect.stringContaining('not saving'), 'error');
    expect(showToast).not.toHaveBeenCalledWith(expect.stringContaining('recovered'), 'success');
  });

  it('warns once when the main save works but the daily backup fails', async () => {
    const showToast = vi.fn();
    saveCoursesToDB.mockResolvedValue('IndexedDB');
    createBackup.mockResolvedValue(false);

    const { result } = renderHook(() => useSyllabusData({ showToast }));
    await waitFor(() => expect(result.current.isReady).toBe(true));

    act(() => {
      result.current.handleCreateTopic('course-1', 'A New Topic');
    });
    await waitFor(
      () =>
        expect(showToast).toHaveBeenCalledWith(
          expect.stringContaining('daily backup could not be written'),
          'info'
        ),
      { timeout: 4000 }
    );
    const backupWarnings = showToast.mock.calls.filter(([msg]) =>
      String(msg).includes('daily backup')
    ).length;

    // A second failing backup must not re-warn — the ref guards it for the session.
    act(() => {
      result.current.handleCreateTopic('course-1', 'Another Topic');
    });
    await new Promise((r) => setTimeout(r, 1500));
    expect(
      showToast.mock.calls.filter(([msg]) => String(msg).includes('daily backup')).length
    ).toBe(backupWarnings);
  });
});
