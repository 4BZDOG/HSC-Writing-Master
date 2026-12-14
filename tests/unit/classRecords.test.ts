import { describe, it, expect } from 'vitest';
import type { Course, EvaluationCriterion, EvaluationResult, Prompt } from '../../types';
import {
  buildClassOverview,
  buildCoverage,
  buildVerbRows,
  buildWeaknesses,
  indexQuestions,
  latestAttempts,
  needingHelp,
  questionText,
  summariseStudent,
  type ClassAttempt,
  type ClassRecord,
} from '../../utils/classRecords';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-10T12:00:00Z').getTime();

const prompt = (id: string, verb: string, totalMarks: number, linkedOutcomes: string[]): Prompt =>
  ({ id, question: `Question ${id}`, verb, totalMarks, linkedOutcomes }) as Prompt;

const course: Course = {
  id: 'c1',
  name: 'Software Engineering',
  outcomes: [
    { code: 'SE-12-01', description: 'explains the social and ethical issues' },
    { code: 'SE-12-02', description: 'designs secure software' },
  ],
  topics: [
    {
      id: 't1',
      name: 'Secure software',
      subTopics: [
        {
          id: 's1',
          name: 'Security',
          dotPoints: [
            {
              id: 'd1',
              description: 'security by design',
              prompts: [
                prompt('p1', 'EXPLAIN', 6, ['SE-12-01']),
                prompt('p2', 'EVALUATE', 10, ['SE-12-02']),
              ],
            },
            {
              id: 'd2',
              description: 'privacy by design',
              prompts: [prompt('p3', 'DEFINE', 2, ['SE-12-01'])],
            },
          ],
        },
      ],
    },
  ],
} as unknown as Course;

const crit = (criterion: string, mark: number, maxMark: number): EvaluationCriterion =>
  ({ criterion, mark, maxMark, feedback: '' }) as EvaluationCriterion;

let n = 0;
const attempt = (
  studentId: string,
  promptId: string,
  mark: number,
  totalMarks: number,
  daysAgo: number,
  extra: Partial<ClassAttempt> = {}
): ClassAttempt => ({
  id: `a${++n}`,
  owner: studentId,
  classId: 'k1',
  studentId,
  promptId,
  at: new Date(NOW - daysAgo * DAY + n).toISOString(),
  attemptNumber: 1,
  draft: 'draft',
  wordCount: 10,
  totalMarks,
  verb: 'EXPLAIN' as ClassAttempt['verb'],
  result: {
    overallMark: mark,
    overallBand: 1,
    overallFeedback: '',
    strengths: [],
    improvements: [],
    criteria: [],
  } as unknown as EvaluationResult,
  assisted: false,
  aiShare: 0,
  ...extra,
});

const record: ClassRecord = {
  id: 'k1',
  ownerId: 'teacher',
  name: '12 SE',
  courseIds: ['c1'],
  students: [
    { id: 's1', name: 'Ava' },
    { id: 's2', name: 'Ben' },
    { id: 's3', name: 'Cy' },
  ],
  createdAt: new Date(NOW).toISOString(),
};

describe('latestAttempts', () => {
  it('keeps each student’s newest try at each question', () => {
    const first = attempt('s1', 'p1', 2, 6, 5);
    const second = attempt('s1', 'p1', 5, 6, 1, { attemptNumber: 2 });
    const other = attempt('s2', 'p1', 3, 6, 3);
    const latest = latestAttempts([second, other, first]);
    expect(latest).toHaveLength(2);
    expect(latest.find((a) => a.studentId === 's1')?.result.overallMark).toBe(5);
  });
});

describe('indexQuestions and questionText', () => {
  it('finds a question’s place, and falls back to the stored snapshot', () => {
    const places = indexQuestions([course]);
    expect(places.get('p3')?.dotPoint).toBe('privacy by design');
    expect(places.get('p3')?.topicName).toBe('Secure software');
    const gone = attempt('s1', 'missing', 1, 2, 1, { snapshot: { question: 'An old question' } });
    expect(questionText(gone, places)).toBe('An old question');
    expect(questionText(attempt('s1', 'p1', 1, 6, 1), places)).toBe('Question p1');
  });
});

describe('buildCoverage', () => {
  it('counts what the class has practised by dot point and outcome', () => {
    const latest = latestAttempts([
      attempt('s1', 'p1', 3, 6, 1),
      attempt('s2', 'p1', 6, 6, 1),
      attempt('s1', 'elsewhere', 1, 4, 1),
      attempt('outsider', 'p3', 2, 2, 1),
    ]);
    const coverage = buildCoverage(latest, [course], new Set(['s1', 's2', 's3']));
    expect(coverage.dotPoints).toBe(2);
    // p3 was only answered by someone not on the roll.
    expect(coverage.untouched).toBe(1);
    const [topic] = coverage.topics;
    expect(topic.questions).toBe(3);
    expect(topic.attempted).toBe(1);
    expect(topic.students).toBe(2);
    expect(topic.share).toBeCloseTo(0.75);
    expect(topic.dotPoints.map((d) => d.attempted)).toEqual([1, 0]);
    const se01 = coverage.outcomes.find((o) => o.key === 'SE-12-01');
    expect(se01?.detail).toBe('explains the social and ethical issues');
    expect(se01?.questions).toBe(2);
    expect(coverage.other?.attempted).toBe(1);
  });
});

describe('buildWeaknesses and buildVerbRows', () => {
  it('groups lost marks by theme, most widespread first', () => {
    const withCriteria = (studentId: string, criteria: EvaluationCriterion[]) => {
      const a = attempt(studentId, 'p1', 3, 6, 1);
      return { ...a, result: { ...a.result, criteria } as EvaluationResult };
    };
    const rows = buildWeaknesses([
      withCriteria('s1', [crit('Uses a specific example', 0, 2), crit('Clear judgement', 1, 2)]),
      withCriteria('s2', [crit('Supports with evidence', 1, 2), crit('Unmatched wording', 0, 4)]),
    ]);
    expect(rows.map((r) => r.key)).toEqual(['examples', 'judgement']);
    expect(rows[0]).toMatchObject({ students: 2, marksLost: 3, questions: 1 });
  });

  it('lists command verbs weakest first', () => {
    const rows = buildVerbRows([
      attempt('s1', 'p1', 5, 6, 1, { verb: 'EXPLAIN' as ClassAttempt['verb'] }),
      attempt('s1', 'p2', 2, 10, 1, { verb: 'EVALUATE' as ClassAttempt['verb'] }),
    ]);
    expect(rows.map((r) => r.key)).toEqual(['EVALUATE', 'EXPLAIN']);
    expect(rows[0].share).toBeCloseTo(0.2);
  });
});

describe('summariseStudent', () => {
  it('flags a student with no work', () => {
    const s = summariseStudent({ id: 's3', name: 'Cy' }, [], NOW);
    expect(s.flags.map((f) => f.kind)).toEqual(['inactive']);
    expect(s.share).toBeNull();
  });

  it('flags low marks, falling marks, quiet spells and AI-leaning wording', () => {
    const marks = [6, 6, 6, 3, 3, 3];
    const mine = marks.map((m, i) => attempt('s1', `q${i}`, m, 6, 30 - i, { assisted: i >= 3 }));
    const s = summariseStudent({ id: 's1', name: 'Ava' }, mine, NOW);
    const kinds = s.flags.map((f) => f.kind).sort();
    expect(kinds).toEqual(['assisted', 'falling', 'inactive']);
    expect(s.trend).toHaveLength(6);

    const low = summariseStudent(
      { id: 's2', name: 'Ben' },
      [attempt('s2', 'p1', 1, 6, 1), attempt('s2', 'p2', 2, 10, 1), attempt('s2', 'p3', 0, 2, 1)],
      NOW
    );
    expect(low.flags.map((f) => f.kind)).toEqual(['low']);
  });

  it('does not flag low marks on too few questions', () => {
    const s = summariseStudent({ id: 's2', name: 'Ben' }, [attempt('s2', 'p1', 0, 6, 1)], NOW);
    expect(s.flags).toEqual([]);
  });
});

describe('buildClassOverview', () => {
  it('summarises the roll and puts learning concerns first', () => {
    const attempts = [
      attempt('s1', 'p1', 6, 6, 1),
      attempt('s2', 'p1', 1, 6, 2),
      attempt('s2', 'p2', 2, 10, 2),
      attempt('s2', 'p3', 0, 2, 2),
      attempt('removed', 'p1', 0, 6, 1),
    ];
    const overview = buildClassOverview(record, attempts, [course], NOW);
    expect(overview.students.map((s) => s.student.name)).toEqual(['Ava', 'Ben', 'Cy']);
    expect(overview.totals.attempts).toBe(4);
    expect(overview.totals.activeStudents).toBe(2);
    expect(needingHelp(overview.students).map((s) => s.student.name)).toEqual(['Ben', 'Cy']);
  });
});
