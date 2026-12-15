import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { Course, Prompt, PromptVerb } from '../../types';

/**
 * Marking, improving and marking again, through the real hooks, as far as the
 * library write. A student who marked the AI's improved version found it missing
 * from the sample answers: it had the same text as the AI sample saved a moment
 * before, and the de-duplication kept the AI copy because it came first. One they
 * had edited was saved, but labelled as their own unaided work.
 */

vi.mock('../../utils/storageUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/storageUtils')>();
  return {
    ...actual,
    loadCoursesFromDB: vi.fn(),
    saveCoursesToDB: vi.fn(),
    saveCoursesMerged: vi.fn(),
    fetchLibrary: vi.fn().mockResolvedValue([]),
    createBackup: vi.fn().mockResolvedValue(true),
    runMigrations: vi.fn((courses: Course[]) => courses),
    readCoursesRev: vi.fn().mockResolvedValue(null),
  };
});
vi.mock('../../services/curriculumService', () => ({
  fetchRemoteCourses: vi.fn(),
  isCurriculumRemote: vi.fn(() => false),
}));
vi.mock('../../services/geminiService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/geminiService')>();
  return { ...actual, evaluateAnswer: vi.fn(), improveAnswer: vi.fn() };
});
vi.mock('../../services/responseService', () => ({
  persistResponse: vi.fn().mockResolvedValue(undefined),
  saveResponseFeedback: vi.fn().mockResolvedValue(undefined),
}));

import { useSyllabusData } from '../../hooks/useSyllabusData';
import { useNavigation } from '../../hooks/useNavigation';
import { useGemini } from '../../hooks/useGemini';
import * as storage from '../../utils/storageUtils';
import * as gemini from '../../services/geminiService';

const prompt = {
  id: 'p1',
  question: 'Describe X.',
  totalMarks: 6,
  verb: 'DESCRIBE' as PromptVerb,
  sampleAnswers: [],
  keywords: ['k'],
  scenario: '',
  linkedOutcomes: [],
  markingCriteria: '',
  isPastHSC: false,
} as unknown as Prompt;

const library = (): Course[] => [
  {
    id: 'c',
    name: 'Course',
    outcomes: [],
    topics: [
      {
        id: 't',
        name: 'Topic',
        subTopics: [
          { id: 's', name: 'Sub', dotPoints: [{ id: 'd', description: 'DP', prompts: [prompt] }] },
        ],
      },
    ],
  } as unknown as Course,
];

const saved = vi.mocked(storage.saveCoursesMerged);

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  localStorage.setItem(storage.STORAGE_KEYS.DATA_VERSION, JSON.stringify(storage.DATA_VERSION));
  vi.mocked(storage.loadCoursesFromDB).mockResolvedValue({ data: library(), source: 'IndexedDB' });
  saved.mockImplementation(async (courses: Course[]) => ({
    status: 'IndexedDB',
    rev: 1,
    merged: courses,
    adopted: new Map(),
  }));
});

const samplesIn = (courses: Course[]) =>
  courses[0].topics[0].subTopics[0].dotPoints[0].prompts[0].sampleAnswers ?? [];

describe('marked and improved answers reach the saved library', () => {
  const lift = { text: 'Lifted answer', keyChanges: ['x'], mark: 4, band: 4 };
  const marked = (overallMark: number, revisedAnswer: unknown) =>
    ({
      overallMark,
      overallBand: overallMark,
      overallFeedback: 'ok',
      quickTip: 'tip',
      strengths: [],
      improvements: [],
      criteria: [],
      revisedAnswer,
    }) as never;

  const mount = async () => {
    const hook = renderHook(() => {
      const data = useSyllabusData({ showToast: vi.fn() } as never);
      const nav = useNavigation(data.courses, data.isReady);
      const ai = useGemini({
        persistMarkedLibrary: data.persistNow,
        showToast: vi.fn(),
        updateCourses: data.updateCourses,
        statePath: nav.statePath,
        currentPrompt: nav.currentPrompt,
        currentCourse: nav.currentCourse,
        onApiKeyInvalid: vi.fn(),
      });
      return { data, nav, ai };
    });
    const { result } = hook;
    await waitFor(() => expect(result.current.data.isReady).toBe(true));
    act(() =>
      result.current.nav.handlePathChange({
        courseId: 'c',
        topicId: 't',
        subTopicId: 's',
        dotPointId: 'd',
        promptId: 'p1',
      })
    );
    await waitFor(() => expect(result.current.nav.currentPrompt?.id).toBe('p1'));
    return result;
  };

  const lastSaved = () => samplesIn(saved.mock.calls.at(-1)?.[0] as Course[]);

  it('saves the answer, its rewrite and a regenerated one, each labelled', async () => {
    vi.mocked(gemini.evaluateAnswer).mockResolvedValue(marked(3, lift));
    vi.mocked(gemini.improveAnswer).mockResolvedValue({
      text: 'Regenerated lift',
      mark: 4,
      band: 4,
      keyChanges: ['y'],
    } as never);
    const result = await mount();

    await act(async () => {
      await result.current.ai.evaluate('my answer', result.current.nav.currentPrompt!);
    });
    await act(async () => {
      await result.current.ai.improveAnswer(
        'my answer',
        result.current.nav.currentPrompt!,
        result.current.ai.evaluationResult!
      );
    });

    // Written straight away, not left to the auto-save a second later.
    await waitFor(() => expect(lastSaved()).toHaveLength(3));
    expect(lastSaved().map((s) => [s.answer, s.source, s.authorship])).toEqual([
      ['my answer', 'USER', 'human'],
      ['Lifted answer', 'AI', 'ai-human'],
      ['Regenerated lift', 'AI', 'ai-human'],
    ]);
    expect(lastSaved().every((s) => typeof s.savedAt === 'number')).toBe(true);
  });

  it('keeps a marked answer that is the AI’s improved version, labelled AI + human', async () => {
    vi.mocked(gemini.evaluateAnswer).mockResolvedValueOnce(marked(3, lift));
    const result = await mount();
    await act(async () => {
      await result.current.ai.evaluate('my answer', result.current.nav.currentPrompt!);
    });

    // "Use this version", then mark it: the same text as the AI sample.
    vi.mocked(gemini.evaluateAnswer).mockResolvedValueOnce(
      marked(4, { text: 'Lifted again', keyChanges: [], mark: 5, band: 5 })
    );
    await act(async () => {
      await result.current.ai.evaluate('Lifted answer', result.current.nav.currentPrompt!);
    });

    await waitFor(() => expect(lastSaved()).toHaveLength(3));
    const mine = lastSaved().find((s) => s.answer === 'Lifted answer');
    expect(mine).toMatchObject({ source: 'USER', mark: 4, authorship: 'ai-human' });
  });
});
