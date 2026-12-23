import { describe, it, expect } from 'vitest';
import type { Course } from '../../types';
import {
  fetchCurriculumRevision,
  savedCopyKey,
  withDeferredSamples,
} from '../../services/curriculumRevision';

describe('savedCopyKey', () => {
  it('names both the revision and the data version', () => {
    expect(savedCopyKey(7, '2.96.0')).toBe('7|2.96.0');
    expect(savedCopyKey(7, '2.96.0')).not.toBe(savedCopyKey(8, '2.96.0'));
    expect(savedCopyKey(7, '2.96.0')).not.toBe(savedCopyKey(7, '2.97.0'));
  });
});

describe('withDeferredSamples', () => {
  it('clears every question\u2019s sample answers and leaves each question waiting to fetch them', () => {
    const course = {
      id: 'c',
      name: 'Course',
      outcomes: [],
      topics: [
        {
          id: 't',
          name: 'Topic',
          performanceBandDescriptors: [],
          subTopics: [
            {
              id: 's',
              name: 'Sub',
              dotPoints: [
                {
                  id: 'd',
                  description: 'Dot',
                  prompts: [
                    {
                      id: 'p1',
                      question: 'Q1',
                      sampleAnswers: [{ id: 'a', band: 6, mark: 4, answer: 'text', source: 'AI' }],
                      draftText: 'my words',
                    },
                    { id: 'p2', question: 'Q2' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as Course;

    const [out] = withDeferredSamples([course]);
    const prompts = out.topics[0].subTopics[0].dotPoints[0].prompts;
    expect(prompts[0]).toMatchObject({ id: 'p1', sampleAnswers: [], pendingSampleAnswersId: 'p1' });
    expect(prompts[1]).toMatchObject({ id: 'p2', sampleAnswers: [], pendingSampleAnswersId: 'p2' });
    // Everything else, including the reader's own words, is kept.
    expect((prompts[0] as unknown as { draftText: string }).draftText).toBe('my words');
    // The input is not changed.
    expect(course.topics[0].subTopics[0].dotPoints[0].prompts[0].sampleAnswers).toHaveLength(1);
  });
});

describe('fetchCurriculumRevision', () => {
  it('reports no revision when Supabase is not configured, so the curriculum loads in full', async () => {
    expect(await fetchCurriculumRevision()).toBeNull();
  });
});
