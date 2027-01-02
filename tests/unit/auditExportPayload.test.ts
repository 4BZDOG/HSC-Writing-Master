import { describe, expect, it } from 'vitest';
import { auditQuestionBaseline, buildAuditExportPayload } from '../../utils/auditExportPayload';
import { analyzeAndSanitizeImportData } from '../../utils/dataManagerUtils';
import type { Course, Prompt, SampleAnswer } from '../../types';

const question = (id: string): Prompt => ({
  id,
  question: 'Explain the impact of a change.',
  verb: 'EXPLAIN',
  totalMarks: 4,
});

const course: Course = {
  id: 'c',
  name: 'History',
  outcomes: [{ code: 'H1', description: 'Explain change' }],
  shippedHash: 'stamp',
  topics: ['t1', 't2'].map((id) => ({
    id,
    name: id,
    year: id === 't1' ? 'year11' : 'year12',
    subTopics: [
      {
        id: id + 's',
        name: 'Society',
        dotPoints: [
          { id: id + 'empty', description: 'Culture', focusAreas: ['Art'], prompts: [] },
          {
            id: id + 'used',
            description: 'Government',
            prompts: [question(id + 'a'), question(id + 'b')],
          },
        ],
      },
      {
        id: id + 'extra',
        name: 'Economy',
        dotPoints: [
          {
            id: id + 'past',
            description: 'Trade',
            prompts: [{ ...question(id + 'paper'), isPastHSC: true }],
          },
        ],
      },
    ],
  })),
};

describe('audit JSON export', () => {
  it('keeps only the No questions gaps across the course, with paths, focus areas and outcomes', () => {
    const payload = buildAuditExportPayload(
      { ...course, papers: ['unrelated'] } as Course,
      'noQuestions'
    );
    const parsed = analyzeAndSanitizeImportData(JSON.parse(JSON.stringify(payload)));
    expect(parsed.type).toBe('courses');
    expect(parsed.data).toEqual([
      {
        id: course.id,
        name: course.name,
        outcomes: course.outcomes,
        topics: course.topics.map((topic) => ({
          ...topic,
          subTopics: [{ ...topic.subTopics[0], dotPoints: [topic.subTopics[0].dotPoints[0]] }],
        })),
      },
    ]);
  });

  it('includes past-paper-only gaps without copying paper content or dropping mixed practice', () => {
    const copy = structuredClone(course);
    copy.topics[0].subTopics[0].dotPoints[1].prompts[0].isPastHSC = true;
    const [partial] = buildAuditExportPayload(copy, 'noPracticeQuestions');
    const dots = partial.topics.flatMap((t) => t.subTopics.flatMap((s) => s.dotPoints));
    expect(dots.map((d) => d.id)).toEqual(['t1empty', 't1past', 't2empty', 't2past']);
    expect(dots.every((d) => d.prompts.length === 0)).toBe(true);
    expect(copy.topics[0].subTopics[1].dotPoints[0].prompts).toHaveLength(1);
  });

  it('includes selected prompts and empty dots in syllabus order even when parents are unchecked', () => {
    const [partial] = buildAuditExportPayload(course, new Set(['t2empty', 't1b']));
    expect(partial.topics.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(partial.topics[0].subTopics).toEqual([
      {
        id: 't1s',
        name: 'Society',
        dotPoints: [{ id: 't1used', description: 'Government', prompts: [question('t1b')] }],
      },
    ]);
    expect(partial.topics[1].subTopics[0].dotPoints).toEqual([
      course.topics[1].subTopics[0].dotPoints[0],
    ]);
  });

  it('never reselects unchecked descendants or turns their parents into false gaps', () => {
    const ids = new Set(['c', 't1', 't1s', 't1used', 't1a']);
    expect(buildAuditExportPayload(course, ids)[0].topics[0].subTopics[0].dotPoints).toEqual([
      { id: 't1used', description: 'Government', prompts: [question('t1a')] },
    ]);
    ids.delete('t1a');
    expect(buildAuditExportPayload(course, ids)).toEqual([]);
    expect(buildAuditExportPayload(course, new Set(['unknown']))).toEqual([]);
    expect(buildAuditExportPayload({ ...course, topics: [] }, 'noQuestions')).toEqual([]);
  });

  it('excludes private and sync data without mutating the original question', () => {
    const copy = structuredClone(course);
    const prompt = copy.topics[0].subTopics[0].dotPoints[1].prompts[0];
    const example: SampleAnswer = {
      id: 'example',
      band: 3,
      mark: 3,
      source: 'AI',
      answer: 'Model',
    };
    const contentFlag = {
      reason: 'Report',
      flaggedBy: 'user',
      flaggedAt: 1,
      status: 'open' as const,
    };
    Object.assign(prompt, {
      userDraft: 'Private',
      draftElapsedSeconds: 7,
      pendingSampleAnswersId: 'server',
      sharedAt: 12,
      contentFlag,
      sampleAnswers: [
        { ...example, contentFlag },
        { ...example, id: 'mine', savedAt: 7 },
        { ...example, id: 'student', source: 'USER' },
        { ...example, id: 'improved', derivedFromStudent: true },
        { ...example, id: 'locked', withheld: true },
      ],
    });
    const [partial] = buildAuditExportPayload(copy, new Set([prompt.id]));
    expect(partial.topics[0].subTopics[0].dotPoints[0].prompts).toEqual([
      { ...question(prompt.id), sampleAnswers: [example] },
    ]);
    expect(prompt.userDraft).toBe('Private');
    expect(prompt.sampleAnswers).toHaveLength(5);
    expect(prompt.sampleAnswers[0].contentFlag).toEqual(contentFlag);
  });
});

it('records the database versions of selected curriculum rows separately from editable content', () => {
  const current = structuredClone(course);
  const [selected, omitted] = current.topics[0].subTopics[0].dotPoints[1].prompts;
  const revision = '2026-01-02T12:00:00.123456Z';
  selected.sharedUpdatedAt = omitted.sharedUpdatedAt = revision;
  selected.sampleAnswers = [
    { id: 'a', source: 'AI', answer: 'An example', mark: 3, band: 3, sharedUpdatedAt: revision },
    {
      id: 'private',
      source: 'USER',
      answer: 'Private',
      mark: 3,
      band: 3,
      sharedUpdatedAt: revision,
    },
  ];

  const [file] = buildAuditExportPayload(current, new Set([selected.id]));
  expect(auditQuestionBaseline(current, file)).toEqual({ [selected.id]: revision, a: revision });
  expect(JSON.stringify(file)).not.toContain('sharedUpdatedAt');
  expect(JSON.stringify(file)).not.toContain('Private');
});
