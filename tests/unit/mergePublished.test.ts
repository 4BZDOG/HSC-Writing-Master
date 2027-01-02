import { describe, expect, it } from 'vitest';
import { assertUniqueCourseIds, mergePublished } from '../../supabase/mergePublished.mjs';

const example = { id: 'a', answer: 'Model answer', mark: 4, band: 4, source: 'AI' };
const question = {
  id: 'p',
  question: 'Explain the change.',
  totalMarks: 4,
  verb: 'EXPLAIN',
  linkedOutcomes: ['O1'],
  keywords: ['growth'],
  relatedTopics: [],
  prerequisiteKnowledge: [],
  markerNotes: [],
  commonStudentErrors: [],
  markingCriteria: '4 marks for a clear explanation',
};
const paper = { id: 'paper', question: 'Hidden', isPastHSC: true, sampleAnswers: [] };
const course = {
  id: 'c',
  name: 'Course',
  outcomes: [{ code: 'O1', description: 'Outcome' }],
  topics: [
    {
      id: 't',
      name: 'Keep topic',
      subTopics: [
        {
          id: 's',
          name: 'Keep subtopic',
          dotPoints: [
            {
              id: 'd',
              description: 'Keep point',
              focusAreas: ['Keep me'],
              prompts: [
                paper,
                {
                  ...question,
                  question: 'Older, much longer wording.',
                  localMetadata: 'Preserved',
                  sampleAnswers: [
                    { ...example, answer: 'Old sample' },
                    { ...example, id: 'keep' },
                  ],
                },
              ],
            },
            { id: 'other', description: 'Other point', prompts: [] },
          ],
        },
      ],
    },
  ],
};
const change = {
  ...question,
  adminPublished: true,
  sampleAnswers: [{ ...example, adminPublished: true }],
};
const underPoint = (prompts: unknown[], id = 'd') => ({
  id: 'c',
  topics: [
    {
      id: 't',
      adminPublished: false,
      subTopics: [
        { id: 's', adminPublished: false, dotPoints: [{ id, adminPublished: false, prompts }] },
      ],
    },
  ],
});

describe('published curriculum Git backup', () => {
  it('keeps order, metadata and hidden rows, appends new questions, and is idempotent', () => {
    const original = structuredClone(course);
    const patch = underPoint([
      { ...change, id: 'new', question: 'Another question', sampleAnswers: [] },
      change,
    ]);
    const result = mergePublished(course, patch);
    const points = result.topics[0].subTopics[0].dotPoints;
    expect(course).toEqual(original);
    expect(points[0].prompts).toEqual([
      paper,
      {
        ...question,
        localMetadata: 'Preserved',
        sampleAnswers: [example, { ...example, id: 'keep' }],
      },
      { ...question, id: 'new', question: 'Another question', sampleAnswers: [] },
    ]);
    expect(points[1]).toEqual(course.topics[0].subTopics[0].dotPoints[1]);
    expect(points[0].focusAreas).toEqual(['Keep me']);
    expect(result.outcomes).toEqual(course.outcomes);
    expect(JSON.stringify(result)).not.toContain('adminPublished');
    expect(JSON.stringify(mergePublished(result, patch))).toEqual(JSON.stringify(result));
  });

  it('applies a sample-only edit without rewriting the parent question', () => {
    const result = mergePublished(
      course,
      underPoint([
        {
          id: 'p',
          adminPublished: false,
          sampleAnswers: change.sampleAnswers,
        },
      ])
    );
    expect(result.topics[0].subTopics[0].dotPoints[0].prompts[1]).toMatchObject({
      question: 'Older, much longer wording.',
      sampleAnswers: [example, { ...example, id: 'keep' }],
    });
  });

  it('adds a new published path including explicit empty focus areas and a portable image', () => {
    const image = { id: 'p', src: 'courseData/images/lesson.png', updatedAt: 12 };
    const patch = {
      id: 'c',
      topics: [
        {
          id: 't',
          adminPublished: true,
          year: 'year11',
          name: 'New topic',
          performanceBandDescriptors: [],
          subTopics: [
            {
              id: 's',
              adminPublished: true,
              name: 'New sub',
              dotPoints: [
                {
                  id: 'd',
                  adminPublished: true,
                  description: 'New point',
                  focusAreas: [],
                  prompts: [{ ...change, scenarioImage: image }],
                },
              ],
            },
          ],
        },
      ],
    };
    const result = mergePublished({ ...course, topics: [] }, patch);
    expect(result.topics[0].year).toBe('year11');
    expect(result.topics[0].subTopics[0].dotPoints[0]).toEqual({
      id: 'd',
      description: 'New point',
      focusAreas: [],
      prompts: [{ ...question, scenarioImage: image, sampleAnswers: [example] }],
    });
  });

  it('rejects collisions across courses, duplicate rows, moves and missing ancestors', () => {
    expect(() => assertUniqueCourseIds([course, { id: 'q', topics: [{ id: 'a' }] }])).toThrow(
      /duplicate/
    );
    expect(() => mergePublished(course, underPoint([change, change]))).toThrow(/duplicate/);
    expect(() => mergePublished(course, underPoint([change], 'other'))).toThrow(/duplicate/);
    expect(() => mergePublished(course, underPoint([change], 'unknown'))).toThrow(/ancestor/);
    expect(() => mergePublished({ ...course, id: 'x' }, underPoint([change]))).toThrow(/course/);
    expect(() => mergePublished(course, underPoint([{ ...change, id: 'paper' }]))).toThrow(
      /past paper/
    );
  });

  it.each([
    { userDraft: 'Private' },
    { created_by: 'Account' },
    { status: 'pending' },
    { unexportableImage: true },
    { scenarioImage: { id: 'p', src: 'courseData/images/../private.png', updatedAt: 1 } },
    { scenarioImage: { id: 'p', src: 'https://host/image.png?token=sensitive', updatedAt: 1 } },
    { sampleAnswers: [{ ...example, adminPublished: true, source: 'USER' }] },
    { sampleAnswers: [{ ...example, adminPublished: true, source: 'HSC_EXEMPLAR' }] },
    { sampleAnswers: [{ ...example, adminPublished: true, savedAt: 5 }] },
    { sampleAnswers: [{ ...example, adminPublished: false }] },
  ])('rejects unapproved fields and sensitive data (case %#)', (extra) => {
    expect(() => mergePublished(course, underPoint([{ ...change, ...extra }]))).toThrow(/snapshot/);
  });
});
