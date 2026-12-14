import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import type { Course, EvaluationCriterion, Prompt } from '../../types';
import type { JournalAttempt } from '../../services/attemptJournal';
import { buildDashboard, indexPrompts, valueGroupOf } from '../../utils/studentDashboard';
import { DashboardView } from '../../components/StudentDashboard';

afterEach(cleanup);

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
              description: 'security',
              prompts: [
                prompt('p1', 'EXPLAIN', 6, ['SE-12-01']),
                prompt('p2', 'EVALUATE', 10, ['SE-12-02']),
                prompt('p3', 'DEFINE', 2, ['SE-12-01']),
              ],
            },
          ],
        },
      ],
    },
  ],
} as unknown as Course;

const crit = (criterion: string, mark: number, maxMark: number): EvaluationCriterion => ({
  criterion,
  mark,
  maxMark,
  feedback: '',
});

let n = 0;
const attempt = (
  promptId: string,
  at: string,
  mark: number,
  totalMarks: number,
  verb: string,
  criteria: EvaluationCriterion[],
  extra: Partial<JournalAttempt> = {}
): JournalAttempt => ({
  id: `a${++n}`,
  owner: 'me',
  promptId,
  at,
  attemptNumber: 1,
  draft: '',
  wordCount: 100,
  totalMarks,
  verb,
  result: {
    overallMark: mark,
    overallBand: 3,
    overallFeedback: '',
    criteria,
  } as unknown as JournalAttempt['result'],
  assisted: false,
  aiShare: 0,
  ...extra,
});

const attempts = (): JournalAttempt[] => [
  attempt('p1', '2026-12-01T01:00:00Z', 3, 6, 'EXPLAIN', [
    crit('Uses relevant examples', 1, 3),
    crit('Explains cause and effect', 2, 3),
  ]),
  attempt(
    'p1',
    '2026-12-03T01:00:00Z',
    5,
    6,
    'EXPLAIN',
    [crit('Uses relevant examples', 2, 3), crit('Explains cause and effect', 3, 3)],
    { attemptNumber: 2 }
  ),
  attempt('p2', '2026-12-02T01:00:00Z', 4, 10, 'EVALUATE', [
    crit('Supports judgement with specific evidence', 1, 4),
    crit('Makes a clear judgement', 2, 4),
    crit('Logical structure', 1, 2),
  ]),
  attempt('p3', '2026-12-03T02:00:00Z', 2, 2, 'DEFINE', [crit('Accurate definition', 2, 2)], {
    assisted: true,
    aiShare: 0.4,
  }),
];

describe('buildDashboard', () => {
  it('indexes every question in the courses', () => {
    expect([...indexPrompts([course]).keys()]).toEqual(['p1', 'p2', 'p3']);
  });

  it('credits each question with its latest attempt', () => {
    const d = buildDashboard(attempts(), [course]);
    expect(d.attempts).toBe(4);
    expect(d.questions).toBe(3);
    // 5/6, 4/10 and 2/2
    expect(d.share).toBeCloseTo((5 / 6 + 0.4 + 1) / 3);
  });

  it('groups by syllabus outcome, weakest first, with the outcome wording', () => {
    const d = buildDashboard(attempts(), [course]);
    expect(d.byOutcome.map((r) => r.label)).toEqual(['SE-12-02', 'SE-12-01']);
    expect(d.byOutcome[0]).toMatchObject({
      detail: 'designs secure software',
      marks: 4,
      available: 10,
    });
    expect(d.byOutcome[1]).toMatchObject({ questions: 2, marks: 7, available: 8 });
  });

  it('groups by command verb and by question value', () => {
    const d = buildDashboard(attempts(), [course]);
    expect(d.byVerb[0].label).toMatch(/evaluate/i);
    expect(d.byValue.map((r) => r.key)).toEqual(['1-3', '4-6', '10+']);
    expect(valueGroupOf(15).key).toBe('10+');
    expect(valueGroupOf(5).key).toBe('4-6');
  });

  it('separates independent from AI-assisted attempts', () => {
    const d = buildDashboard(attempts(), [course]);
    expect(d.split.independent.attempts).toBe(3);
    expect(d.split.assisted).toEqual({ attempts: 1, share: 1 });
  });

  it('finds a weakness that recurs across questions by what the criteria are about', () => {
    const d = buildDashboard(attempts(), [course]);
    const examples = d.weaknesses.find((w) => w.key === 'examples');
    expect(examples).toMatchObject({ questions: 2, marksLost: 4 });
    // Structure cost marks on one question only, so it is not recurring.
    expect(d.weaknesses.find((w) => w.key === 'structure')).toBeUndefined();
  });

  it('recommends the weakest outcome, verb and habit to revise', () => {
    const d = buildDashboard(attempts(), [course]);
    expect(d.recommendations.map((r) => r.kind)).toEqual(['outcome', 'verb', 'weakness']);
    expect(d.recommendations[0].title).toBe('Revise outcome SE-12-02');
  });

  it('shows how a rewritten question improved, and the standing over time', () => {
    const d = buildDashboard(attempts(), [course]);
    expect(d.improvements).toEqual([
      expect.objectContaining({ promptId: 'p1', first: expect.objectContaining({ mark: 3 }) }),
    ]);
    expect(d.improvements[0].latest.mark).toBe(5);
    expect(d.trend.length).toBeGreaterThanOrEqual(2);
    expect(d.trend[d.trend.length - 1].share).toBeCloseTo(d.share);
  });

  it('lists recent attempts newest first and best attempts by share', () => {
    const d = buildDashboard(attempts(), [course]);
    expect(d.recent[0].promptId).toBe('p3');
    expect(d.best.map((a) => a.promptId)).toEqual(['p3', 'p1', 'p2']);
  });

  it('still works when a question is no longer in the library', () => {
    const d = buildDashboard(attempts(), []);
    expect(d.byOutcome).toEqual([]);
    expect(d.recent[0].question).toMatch(/no longer in the library/);
  });
});

describe('DashboardView', () => {
  it('shows every section of the dashboard', () => {
    render(<DashboardView dashboard={buildDashboard(attempts(), [course])} />);
    for (const name of [
      'What to revise next',
      'Improvement over time',
      'Independent and AI-assisted',
      'Recurring weaknesses',
      'By syllabus outcome',
      'By command verb',
      'By question value',
      'Recent attempts',
      'Best attempts',
    ]) {
      expect(screen.getByRole('region', { name })).toBeTruthy();
    }
    const rewritten = screen.getByRole('list', { name: 'Questions you have rewritten' });
    expect(within(rewritten).getByText('3 → 5/6')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Average share of the marks went from/ })).toBeTruthy();
    expect(screen.getByText('designs secure software')).toBeTruthy();
  });
});
