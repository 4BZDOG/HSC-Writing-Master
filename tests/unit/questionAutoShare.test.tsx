import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { Course, Prompt, SampleAnswer, StatePath, UserRole } from '../../types';

/**
 * Automatic sharing from the syllabus hook. A question the user writes or
 * generates is sent to the library on creation, and an edit to it is sent once
 * the edits settle. A shipped question, which carries no stamp, is never sent by
 * an edit. A student's sample answer is not sent at all; a teacher's is.
 */

vi.mock('../../services/curriculumService', () => ({
  fetchRemoteCourses: vi.fn().mockResolvedValue([]),
  isCurriculumRemote: vi.fn(() => true),
  fetchRemoteSampleAnswers: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../services/contributionService', () => ({
  shareQuestionAutomatically: vi.fn(),
  shareSampleAnswerAutomatically: vi.fn(),
  saveTopicContribution: vi.fn(),
  saveSubTopicContribution: vi.fn(),
  saveDotPointContribution: vi.fn(),
  updateCourseStatus: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../utils/storageUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/storageUtils')>();
  return {
    ...actual,
    loadCoursesFromDB: vi.fn().mockResolvedValue({ data: [], source: 'IndexedDB' }),
    saveCoursesToDB: vi.fn().mockResolvedValue(undefined),
    fetchLibrary: vi.fn().mockResolvedValue([]),
    createBackup: vi.fn().mockResolvedValue(true),
    saveToLibrary: vi.fn(),
    deleteFromLibrary: vi.fn(),
  };
});

import { useSyllabusData } from '../../hooks/useSyllabusData';
import {
  shareQuestionAutomatically,
  shareSampleAnswerAutomatically,
} from '../../services/contributionService';
import { loadCoursesFromDB } from '../../utils/storageUtils';

const shipped: Prompt = {
  id: 'shipped-1',
  question: 'A shipped question.',
  totalMarks: 4,
  verb: 'Explain',
  sampleAnswers: [],
} as unknown as Prompt;

const course: Course = {
  id: 'course-1',
  name: 'Course',
  outcomes: [],
  topics: [
    {
      id: 'topic-1',
      name: 'Topic',
      subTopics: [
        {
          id: 'sub-1',
          name: 'Sub',
          dotPoints: [{ id: 'dp-1', description: 'Dot point', prompts: [shipped] }],
        },
      ],
    },
  ],
} as unknown as Course;

const path: StatePath = {
  courseId: 'course-1',
  topicId: 'topic-1',
  subTopicId: 'sub-1',
  dotPointId: 'dp-1',
};

const setup = async (role: UserRole) => {
  const showToast = vi.fn();
  const hook = renderHook(() => useSyllabusData({ showToast, libraryRole: role }));
  await waitFor(() => expect(hook.result.current.isReady).toBe(true));
  return { ...hook, showToast };
};

/** The question as it sits in the hook's courses, read back out of the hook. */
const promptNow = (result: { current: { courses: Course[] } }, id: string): Prompt | undefined =>
  result.current.courses[0]?.topics[0]?.subTopics[0]?.dotPoints[0]?.prompts.find(
    (p) => p.id === id
  );

beforeEach(() => {
  vi.clearAllMocks();
  (loadCoursesFromDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: [course],
    source: 'IndexedDB',
  });
  vi.mocked(shareQuestionAutomatically).mockResolvedValue({ published: true, score: 90 });
  vi.mocked(shareSampleAnswerAutomatically).mockResolvedValue({ published: false, score: 40 });
});

afterEach(() => {
  vi.useRealTimers();
});

const newQuestion = (id: string): Prompt =>
  ({ id, question: 'A new question.', totalMarks: 4, verb: 'Explain' }) as unknown as Prompt;

const sample = (id: string): SampleAnswer =>
  ({ id, band: 5, mark: 4, answer: 'An answer.', source: 'USER' }) as SampleAnswer;

describe('automatic sharing from the syllabus hook', () => {
  it('sends a question a teacher creates, and stamps it as the user’s own', async () => {
    const { result } = await setup('teacher');

    await act(async () => {
      await result.current.handleGeneratePrompt(path, newQuestion('new-1'));
    });

    await waitFor(() => expect(shareQuestionAutomatically).toHaveBeenCalledTimes(1));
    expect(shareQuestionAutomatically).toHaveBeenCalledWith(
      'dp-1',
      expect.objectContaining({ id: 'new-1', sharedAt: expect.any(Number) })
    );
    await waitFor(() => expect(promptNow(result, 'new-1')?.sharedAt).toEqual(expect.any(Number)));
  });

  it('sends a question a student creates, since a question is not student writing', async () => {
    const { result } = await setup('user');

    await act(async () => {
      await result.current.handleGeneratePrompt(path, newQuestion('new-2'));
    });

    await waitFor(() => expect(shareQuestionAutomatically).toHaveBeenCalledTimes(1));
  });

  it('sends nothing for a guest or parent', async () => {
    const { result } = await setup('guest');

    await act(async () => {
      await result.current.handleGeneratePrompt(path, newQuestion('new-3'));
    });

    expect(shareQuestionAutomatically).not.toHaveBeenCalled();
  });

  it('does not send a student’s sample answer, however it was made', async () => {
    const { result } = await setup('user');

    await act(async () => {
      result.current.handleSampleAnswerGenerated({ ...path, promptId: 'shipped-1' }, sample('s-1'));
    });

    expect(shareSampleAnswerAutomatically).not.toHaveBeenCalled();
  });

  it('sends a sample answer a teacher writes', async () => {
    const { result } = await setup('teacher');

    await act(async () => {
      result.current.handleSampleAnswerGenerated({ ...path, promptId: 'shipped-1' }, sample('s-2'));
    });

    await waitFor(() => expect(shareSampleAnswerAutomatically).toHaveBeenCalledTimes(1));
    expect(shareSampleAnswerAutomatically).toHaveBeenCalledWith(
      'shipped-1',
      expect.objectContaining({ id: 's-2' })
    );
  });

  it('does not send a shipped question on an edit, because it carries no stamp', async () => {
    const { result } = await setup('teacher');
    vi.useFakeTimers();

    act(() => {
      result.current.scheduleQuestionShare({ ...path, promptId: 'shipped-1' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(shareQuestionAutomatically).not.toHaveBeenCalled();
  });

  it('sends the user’s own question once its edits settle, and not before', async () => {
    const { result } = await setup('teacher');
    await act(async () => {
      await result.current.handleGeneratePrompt(path, newQuestion('new-4'));
    });
    vi.useFakeTimers();
    vi.mocked(shareQuestionAutomatically).mockClear();

    act(() => {
      result.current.updateCourses((draft: any) => {
        draft[0].topics[0].subTopics[0].dotPoints[0].prompts.find(
          (p: Prompt) => p.id === 'new-4'
        )!.question = 'Edited wording.';
      });
    });
    act(() => result.current.scheduleQuestionShare({ ...path, promptId: 'new-4' }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2900);
    });
    expect(shareQuestionAutomatically).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(shareQuestionAutomatically).toHaveBeenCalledTimes(1);
    expect(shareQuestionAutomatically).toHaveBeenCalledWith(
      'dp-1',
      expect.objectContaining({ id: 'new-4', question: 'Edited wording.' })
    );
  });
});
