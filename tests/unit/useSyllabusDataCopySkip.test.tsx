import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { Course } from '../../types';

/**
 * Repeat loads in Supabase mode (schema.sql §38). A saved copy built at the
 * server's current curriculum revision is used as it is, and the download is
 * skipped. The skip applies only to the deferred-sample load, and clears the
 * sample answers a reader opened, so the copy matches a fresh load.
 */

vi.mock('../../utils/storageUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/storageUtils')>();
  return {
    ...actual,
    loadCoursesFromDB: vi.fn(),
    readCoursesRev: vi.fn().mockResolvedValue(3),
    saveCoursesMerged: vi.fn(),
    safeGetItem: vi.fn(),
    safeSetItem: vi.fn(),
    fetchLibrary: vi.fn().mockResolvedValue([]),
    saveCoursesToDB: vi.fn().mockResolvedValue(undefined),
    createBackup: vi.fn(),
    saveToLibrary: vi.fn(),
    deleteFromLibrary: vi.fn(),
  };
});

vi.mock('../../services/curriculumService', () => ({
  fetchRemoteCourses: vi.fn(),
  isCurriculumRemote: vi.fn(() => true),
}));

vi.mock('../../services/curriculumRevision', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/curriculumRevision')>();
  return { ...actual, fetchCurriculumRevision: vi.fn() };
});

vi.mock('../../services/contributionService', () => ({
  saveSampleAnswerContribution: vi.fn(),
  saveTopicContribution: vi.fn(),
  saveSubTopicContribution: vi.fn(),
  saveDotPointContribution: vi.fn(),
  updateCourseStatus: vi.fn().mockResolvedValue(undefined),
  requestQualityScreen: vi.fn(),
}));

import { useSyllabusData } from '../../hooks/useSyllabusData';
import { DATA_VERSION, STORAGE_KEYS } from '../../utils/storageUtils';
import * as storage from '../../utils/storageUtils';
import { fetchRemoteCourses } from '../../services/curriculumService';
import { fetchCurriculumRevision, savedCopyKey } from '../../services/curriculumRevision';

const copyStorageKey = `${STORAGE_KEYS.CURRICULUM_COPY}:guest`;

/** One course with one question that has a written sample answer, as a saved copy holds it. */
const savedCourse = (): Course =>
  ({
    id: 'course-1',
    name: 'Software Engineering',
    outcomes: [],
    topics: [
      {
        id: 'topic-1',
        name: 'Topic',
        performanceBandDescriptors: [],
        subTopics: [
          {
            id: 'sub-1',
            name: 'Sub-topic',
            dotPoints: [
              {
                id: 'dot-1',
                description: 'Dot point',
                prompts: [
                  {
                    id: 'prompt-1',
                    question: 'Explain it.',
                    verb: 'EXPLAIN',
                    totalMarks: 4,
                    linkedOutcomes: [],
                    relatedTopics: [],
                    prerequisiteKnowledge: [],
                    markerNotes: [],
                    commonStudentErrors: [],
                    keywords: [],
                    sampleAnswers: [
                      { id: 'answer-1', band: 6, mark: 4, answer: 'Opened earlier', source: 'AI' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }) as unknown as Course;

const fetchRevision = vi.mocked(fetchCurriculumRevision);
const remoteCourses = vi.mocked(fetchRemoteCourses);
const loadFromDb = vi.mocked(storage.loadCoursesFromDB);
const getItem = vi.mocked(storage.safeGetItem);
const setItem = vi.mocked(storage.safeSetItem);
const savedMerge = vi.mocked(storage.saveCoursesMerged);

/** The saved copy's key as the given revision leaves it, or nothing saved. */
const savedKeyAt = (key: string, saved: string | null) => (k: string, fallback: unknown) =>
  k === key ? saved : fallback;

beforeEach(() => {
  vi.clearAllMocks();
  getItem.mockImplementation((k: string, fallback: unknown) => fallback as never);
  savedMerge.mockImplementation(async (courses) => ({
    status: 'IndexedDB',
    rev: 4,
    merged: courses,
    adopted: new Map(),
  }));
  remoteCourses.mockResolvedValue([savedCourse()]);
});

describe('a repeat load with the curriculum unchanged', () => {
  it('uses the saved copy, skips the download, and clears the answers opened last time', async () => {
    fetchRevision.mockResolvedValue(7);
    getItem.mockImplementation(savedKeyAt(copyStorageKey, savedCopyKey(7, DATA_VERSION)) as never);
    loadFromDb.mockResolvedValue({ data: [savedCourse()], source: 'IndexedDB' });

    const { result } = renderHook(() =>
      useSyllabusData({
        showToast: vi.fn(),
        accountId: undefined,
        isGuest: true,
        deferSamples: true,
      })
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(remoteCourses).not.toHaveBeenCalled();
    const prompt = result.current.courses[0].topics[0].subTopics[0].dotPoints[0].prompts[0];
    expect(prompt.sampleAnswers).toEqual([]);
    expect(prompt.pendingSampleAnswersId).toBe('prompt-1');
    expect(result.current.storageStatus).toBe('Supabase');
  });
});

describe('a load that must download the curriculum', () => {
  it('downloads when the revision has moved on, and marks the copy once it is saved', async () => {
    fetchRevision.mockResolvedValue(7);
    getItem.mockImplementation(savedKeyAt(copyStorageKey, savedCopyKey(6, DATA_VERSION)) as never);
    loadFromDb.mockResolvedValue({ data: [savedCourse()], source: 'IndexedDB' });

    const { result } = renderHook(() =>
      useSyllabusData({ showToast: vi.fn(), isGuest: true, deferSamples: true })
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(remoteCourses).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith(copyStorageKey, savedCopyKey(7, DATA_VERSION));
  });

  it('downloads, and does not mark a copy, when the server has no revision yet', async () => {
    fetchRevision.mockResolvedValue(null);

    const { result } = renderHook(() =>
      useSyllabusData({ showToast: vi.fn(), isGuest: true, deferSamples: true })
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(remoteCourses).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalledWith(copyStorageKey, expect.anything());
  });

  it('downloads when the saved copy was built under another data version', async () => {
    fetchRevision.mockResolvedValue(7);
    getItem.mockImplementation(savedKeyAt(copyStorageKey, savedCopyKey(7, '0.0.1')) as never);
    loadFromDb.mockResolvedValue({ data: [savedCourse()], source: 'IndexedDB' });

    const { result } = renderHook(() =>
      useSyllabusData({ showToast: vi.fn(), isGuest: true, deferSamples: true })
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(remoteCourses).toHaveBeenCalledTimes(1);
  });

  it('never skips for a curator, whose copy holds every sample answer', async () => {
    fetchRevision.mockResolvedValue(7);
    getItem.mockImplementation(savedKeyAt(copyStorageKey, savedCopyKey(7, DATA_VERSION)) as never);

    const { result } = renderHook(() =>
      useSyllabusData({ showToast: vi.fn(), isGuest: true, deferSamples: false })
    );
    await waitFor(() => expect(result.current.isReady).toBe(true));

    expect(fetchRevision).not.toHaveBeenCalled();
    expect(remoteCourses).toHaveBeenCalledTimes(1);
  });
});
