import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Course, Prompt, PromptVerb } from '../../types';

/**
 * Filling in a question's missing terms, scenario and outcomes runs in the background when the
 * question is opened. The student is usually typing by the time it lands, and may have moved on.
 * Either used to throw the result away and leave the "filling in" notice on.
 */

vi.mock('../../services/geminiService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/geminiService')>()),
  enrichPromptDetails: vi.fn(),
}));
vi.mock('../../services/responseService', () => ({
  persistResponse: vi.fn().mockResolvedValue(undefined),
  saveResponseFeedback: vi.fn().mockResolvedValue(undefined),
}));

import { useGemini } from '../../hooks/useGemini';
import * as gemini from '../../services/geminiService';

const question = (id: string, over: Partial<Prompt> = {}): Prompt =>
  ({
    id,
    question: 'Describe X.',
    totalMarks: 4,
    verb: 'DESCRIBE' as PromptVerb,
    sampleAnswers: [],
    keywords: [],
    scenario: '',
    linkedOutcomes: ['O1'],
    ...over,
  }) as Prompt;

const FILLED = { keywords: ['k'], scenario: 's', linkedOutcomes: [] };
const COMPLETE = { keywords: ['k'], scenario: 's' };

type Reply = { resolve: (value: unknown) => void; reject: (error: Error) => void };
let replies: Reply[];
let library: Course[];

beforeEach(() => {
  replies = [];
  vi.mocked(gemini.enrichPromptDetails).mockReset();
  vi.mocked(gemini.enrichPromptDetails).mockImplementation(
    () => new Promise((resolve, reject) => replies.push({ resolve, reject })) as never
  );
});

/** Opens the hook on `open`, over a library that holds `questions`. */
const start = (questions: Prompt[], open: string) => {
  library = [
    {
      id: 'c',
      name: 'Biology',
      outcomes: [],
      topics: [
        {
          id: 't',
          name: 'T',
          subTopics: [
            { id: 's', name: 'S', dotPoints: [{ id: 'd', description: 'D', prompts: questions }] },
          ],
        },
      ],
    },
  ] as unknown as Course[];
  const stored = (id: string) =>
    library[0].topics[0].subTopics[0].dotPoints[0].prompts.find((p) => p.id === id)!;
  const steady = {
    showToast: vi.fn(),
    updateCourses: vi.fn((recipe: (draft: Course[]) => void) => recipe(library)),
    onApiKeyInvalid: vi.fn(),
  };
  // A new course and question object each time, as an autosaved draft produces.
  const at = (id: string, userDraft = '') => ({
    ...steady,
    statePath: { courseId: 'c', topicId: 't', subTopicId: 's', dotPointId: 'd', promptId: id },
    currentPrompt: { ...stored(id), userDraft },
    currentCourse: { ...library[0] },
  });
  const hook = renderHook((props: ReturnType<typeof at>) => useGemini(props as never), {
    initialProps: at(open),
  });
  return { ...hook, at, stored };
};

describe('a question being filled in', () => {
  it('keeps the result when the draft autosaves in the meantime', async () => {
    const { result, rerender, at, stored } = start([question('a')], 'a');
    expect(result.current.isEnriching).toBe(true);

    rerender(at('a', 'My first sentence.'));
    expect(result.current.isEnriching).toBe(true);
    await act(async () => replies[0].resolve(FILLED));

    expect(stored('a')).toMatchObject({ keywords: ['k'], scenario: 's' });
    expect(result.current.isEnriching).toBe(false);
    expect(gemini.enrichPromptDetails).toHaveBeenCalledTimes(1);
  });

  it('files the result under its own question after the student opens another', async () => {
    const { result, rerender, at, stored } = start([question('a'), question('b', COMPLETE)], 'a');

    rerender(at('b'));
    // The notice is about the question on screen, and this one has everything.
    expect(result.current.isEnriching).toBe(false);
    await act(async () => replies[0].resolve({ ...FILLED, scenario: 'for a' }));

    expect(stored('a').scenario).toBe('for a');
    expect(stored('b').scenario).toBe('s');
    expect(result.current.isEnriching).toBe(false);
  });

  it('shows the notice again on return, and does not ask twice', async () => {
    const { result, rerender, at } = start([question('a'), question('b', COMPLETE)], 'a');
    rerender(at('b'));
    rerender(at('a'));
    expect(result.current.isEnriching).toBe(true);
    expect(gemini.enrichPromptDetails).toHaveBeenCalledTimes(1);

    await act(async () => replies[0].resolve(FILLED));
    expect(result.current.isEnriching).toBe(false);
  });

  it('leaves the notice on when it is another question that finishes', async () => {
    const { result, rerender, at } = start([question('a'), question('b')], 'a');
    rerender(at('b'));
    await act(async () => replies[0].resolve(FILLED));
    expect(result.current.isEnriching).toBe(true);
    await act(async () => replies[1].resolve(FILLED));
    expect(result.current.isEnriching).toBe(false);
  });

  it('does not overwrite what was written by hand while it ran', async () => {
    const { rerender, at, stored } = start([question('a')], 'a');
    stored('a').scenario = 'Written by the teacher.';
    rerender(at('a'));
    await act(async () => replies[0].resolve(FILLED));
    expect(stored('a')).toMatchObject({ scenario: 'Written by the teacher.', keywords: ['k'] });
  });

  it('reports a failure only on the question it belongs to', async () => {
    const { result, rerender, at } = start([question('a'), question('b', COMPLETE)], 'a');
    rerender(at('b'));
    await act(async () => replies[0].reject(new Error('No reply')));
    expect(result.current.enrichError).toBeNull();
  });
});
