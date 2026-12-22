import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { Course } from '../../types';
import { useDraftSync } from '../../hooks/useDraftSync';

const mocks = vi.hoisted(() => ({
  fetchResponseDrafts: vi.fn(),
  fetchResponseDraftCopies: vi.fn(),
  saveResponseDraft: vi.fn(),
  keepResponseDraftCopy: vi.fn(),
  deleteResponseDraftCopy: vi.fn(),
  readDraftSyncBase: vi.fn(),
  writeDraftSyncBase: vi.fn(),
}));

vi.mock('../../services/responseDraftService', () => {
  class DraftRejectedError extends Error {}
  return {
    DraftRejectedError,
    fetchResponseDrafts: mocks.fetchResponseDrafts,
    fetchResponseDraftCopies: mocks.fetchResponseDraftCopies,
    saveResponseDraft: mocks.saveResponseDraft,
    keepResponseDraftCopy: mocks.keepResponseDraftCopy,
    deleteResponseDraftCopy: mocks.deleteResponseDraftCopy,
  };
});

vi.mock('../../utils/storageUtils', () => ({
  readDraftSyncBase: mocks.readDraftSyncBase,
  writeDraftSyncBase: mocks.writeDraftSyncBase,
}));

import { DraftRejectedError } from '../../services/responseDraftService';

/** One question, `q1`, in a library the hook is given. */
const libraryWith = (draft: string | undefined, elapsed = 0): Course[] =>
  [
    {
      id: 'c',
      name: 'C',
      outcomes: [],
      topics: [
        {
          id: 't',
          name: 'T',
          subTopics: [
            {
              id: 's',
              name: 'S',
              dotPoints: [
                {
                  id: 'd',
                  description: 'D',
                  prompts: [
                    {
                      id: 'q1',
                      question: 'Q',
                      totalMarks: 4,
                      userDraft: draft,
                      draftElapsedSeconds: elapsed,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ] as unknown as Course[];

const textOf = (courses: Course[]) =>
  (courses[0].topics[0].subTopics[0].dotPoints[0].prompts[0] as { userDraft?: string }).userDraft;

const accountDraft = (rev: number, text: string, elapsed = 0) => ({
  rev,
  text,
  elapsed,
  updatedAt: '2026-12-22T06:00:00Z',
});

/** Mounts the hook. The library is mutated in place, as an immer recipe would leave it. */
const mount = (courses: Course[], enabled = true) => {
  const updateCourses = vi.fn((recipe: (draft: Course[]) => void) => recipe(courses));
  const announceDraftChanges = vi.fn();
  const hook = renderHook(
    (props: { courses: Course[] }) =>
      useDraftSync({
        enabled,
        scope: 'account-1',
        ready: true,
        courses: props.courses,
        updateCourses,
        announceDraftChanges,
      }),
    { initialProps: { courses } }
  );
  return { hook, updateCourses, announceDraftChanges };
};

beforeEach(() => {
  mocks.readDraftSyncBase.mockResolvedValue(undefined);
  mocks.writeDraftSyncBase.mockResolvedValue(true);
  mocks.fetchResponseDraftCopies.mockResolvedValue([]);
  mocks.fetchResponseDrafts.mockResolvedValue({ drafts: new Map(), copies: [] });
  mocks.saveResponseDraft.mockReset();
  mocks.keepResponseDraftCopy.mockReset().mockResolvedValue(undefined);
  mocks.deleteResponseDraftCopy.mockReset().mockResolvedValue(undefined);
  mocks.fetchResponseDrafts.mockClear();
});

afterEach(() => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});

describe('useDraftSync', () => {
  it('takes a draft written on another device into the library', async () => {
    mocks.fetchResponseDrafts.mockResolvedValue({
      drafts: new Map([['q1', accountDraft(2, 'Written on the phone', 90)]]),
      copies: [],
    });
    const courses = libraryWith(undefined, 0);
    const { announceDraftChanges, hook } = mount(courses);

    await waitFor(() => expect(textOf(courses)).toBe('Written on the phone'));
    expect(announceDraftChanges).toHaveBeenCalledWith([
      { promptId: 'q1', previous: '', userDraft: 'Written on the phone' },
    ]);
    expect(mocks.saveResponseDraft).not.toHaveBeenCalled();
    await waitFor(() => expect(hook.result.current.status).toBe('idle'));
  });

  it('starts an account copy from text typed on this device', async () => {
    mocks.saveResponseDraft.mockResolvedValue({ status: 'saved', rev: 1, elapsed: 0 });
    const courses = libraryWith('Typed here');
    mount(courses);

    await waitFor(() =>
      expect(mocks.saveResponseDraft).toHaveBeenCalledWith({
        promptId: 'q1',
        text: 'Typed here',
        elapsed: 0,
        baseRev: 0,
      })
    );
    await waitFor(() =>
      expect(mocks.writeDraftSyncBase).toHaveBeenCalledWith('account-1', {
        q1: { rev: 1, text: 'Typed here', elapsed: 0 },
      })
    );
  });

  it('reports a conflict and sends nothing until the student chooses', async () => {
    mocks.readDraftSyncBase.mockResolvedValue({ q1: { rev: 2, text: 'Old', elapsed: 0 } });
    mocks.fetchResponseDrafts.mockResolvedValue({
      drafts: new Map([['q1', accountDraft(3, 'Phone words')]]),
      copies: [],
    });
    const courses = libraryWith('Laptop words');
    const { hook } = mount(courses);

    await waitFor(() => expect(hook.result.current.conflicts.get('q1')?.text).toBe('Phone words'));
    expect(mocks.saveResponseDraft).not.toHaveBeenCalled();
    expect(textOf(courses)).toBe('Laptop words');
  });

  it("keeps this device's version and keeps the other as a copy", async () => {
    mocks.readDraftSyncBase.mockResolvedValue({ q1: { rev: 2, text: 'Old', elapsed: 0 } });
    mocks.fetchResponseDrafts.mockResolvedValue({
      drafts: new Map([['q1', accountDraft(3, 'Phone words')]]),
      copies: [],
    });
    mocks.saveResponseDraft.mockResolvedValue({ status: 'saved', rev: 4, elapsed: 0 });
    const courses = libraryWith('Laptop words');
    const { hook } = mount(courses);
    await waitFor(() => expect(hook.result.current.conflicts.has('q1')).toBe(true));

    await act(async () => {
      await hook.result.current.keepThisVersion('q1');
    });

    expect(mocks.saveResponseDraft).toHaveBeenCalledWith({
      promptId: 'q1',
      text: 'Laptop words',
      elapsed: 0,
      baseRev: 3,
      keepCopy: true,
    });
    expect(hook.result.current.conflicts.has('q1')).toBe(false);
  });

  it("uses the other device's version, and keeps this device's words as a copy", async () => {
    mocks.readDraftSyncBase.mockResolvedValue({ q1: { rev: 2, text: 'Old', elapsed: 0 } });
    mocks.fetchResponseDrafts.mockResolvedValue({
      drafts: new Map([['q1', accountDraft(3, 'Phone words')]]),
      copies: [],
    });
    const courses = libraryWith('Laptop words');
    const { hook, announceDraftChanges } = mount(courses);
    await waitFor(() => expect(hook.result.current.conflicts.has('q1')).toBe(true));

    await act(async () => {
      await hook.result.current.useOtherVersion('q1');
    });

    expect(mocks.keepResponseDraftCopy).toHaveBeenCalledWith({
      promptId: 'q1',
      text: 'Laptop words',
      elapsed: 0,
    });
    expect(textOf(courses)).toBe('Phone words');
    expect(announceDraftChanges).toHaveBeenCalledWith([
      { promptId: 'q1', previous: 'Laptop words', userDraft: 'Phone words' },
    ]);
    expect(hook.result.current.conflicts.has('q1')).toBe(false);
  });

  it('does not send a draft the account has refused again on the next cycle', async () => {
    mocks.saveResponseDraft.mockRejectedValue(new DraftRejectedError('too long'));
    const courses = libraryWith('Refused words');
    const { hook } = mount(courses);
    await waitFor(() => expect(mocks.saveResponseDraft).toHaveBeenCalledTimes(1));

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(hook.result.current.status).toBe('idle'));
    expect(mocks.saveResponseDraft).toHaveBeenCalledTimes(1);
  });

  it('reports offline and changes nothing when the account cannot be read', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    mocks.fetchResponseDrafts.mockRejectedValue(new TypeError('Failed to fetch'));
    const courses = libraryWith('Written offline');
    const { hook } = mount(courses);

    await waitFor(() => expect(hook.result.current.status).toBe('offline'));
    expect(mocks.saveResponseDraft).not.toHaveBeenCalled();
    expect(textOf(courses)).toBe('Written offline');
  });

  it('reports an error and changes nothing while online when the account cannot be read', async () => {
    // What a device sees before schema §37 is applied: the tables do not exist yet.
    mocks.fetchResponseDrafts.mockRejectedValue(new Error('Could not read your drafts: not found'));
    const courses = libraryWith('Written before the schema');
    const { hook } = mount(courses);

    await waitFor(() => expect(hook.result.current.status).toBe('error'));
    expect(mocks.saveResponseDraft).not.toHaveBeenCalled();
    expect(hook.result.current.conflicts.size).toBe(0);
    expect(hook.result.current.copies.size).toBe(0);
    expect(textOf(courses)).toBe('Written before the schema');
  });

  it('does nothing for an account that is not synced', async () => {
    const { hook } = mount(libraryWith('Local only'), false);

    expect(hook.result.current.status).toBe('off');
    expect(mocks.fetchResponseDrafts).not.toHaveBeenCalled();
    expect(mocks.saveResponseDraft).not.toHaveBeenCalled();
  });
});
