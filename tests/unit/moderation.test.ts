import { describe, it, expect } from 'vitest';
import type { EvaluationResult } from '../../types';
import { buildVerbRows, markOf, shareOfAttempt, type ClassAttempt } from '../../utils/classRecords';
import {
  agreementSummary,
  bandOf,
  describeGap,
  moderate,
  moderationQueue,
} from '../../utils/moderation';
import { getBandForMark, getPromptTermInfo } from '../../data/commandTerms';

let n = 0;
const attempt = (
  studentId: string,
  promptId: string,
  mark: number,
  totalMarks: number,
  extra: Partial<ClassAttempt> = {}
): ClassAttempt => ({
  id: `a${++n}`,
  owner: studentId,
  classId: 'k1',
  studentId,
  promptId,
  at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(),
  attemptNumber: 1,
  draft: 'draft',
  wordCount: 1,
  totalMarks,
  verb: 'EXPLAIN' as ClassAttempt['verb'],
  result: { overallMark: mark, overallBand: 3, criteria: [] } as unknown as EvaluationResult,
  assisted: false,
  aiShare: 0,
  ...extra,
});

const students = [
  { id: 's1', name: 'Ava' },
  { id: 's2', name: 'Ben' },
];

describe('moderate', () => {
  it('keeps the AI mark and sets the teacher’s, within the question’s total', () => {
    const a = attempt('s1', 'p1', 5, 6);
    const m = moderate(a, 7.4, '  Too generous on examples ', 'Ms Lee', new Date('2026-12-02'));
    expect(m.result.overallMark).toBe(5);
    expect(m.moderation).toEqual({
      mark: 6,
      note: 'Too generous on examples',
      by: 'Ms Lee',
      at: '2026-12-02T00:00:00.000Z',
    });
    expect(moderate(a, -2, '', 'Ms Lee').moderation?.mark).toBe(0);
    expect(moderate(a, 3, ' ', 'Ms Lee').moderation).not.toHaveProperty('note');
  });

  it('takes the teacher’s mark off again', () => {
    const m = moderate(attempt('s1', 'p1', 5, 6), 3, '', 'Ms Lee');
    expect(moderate(m, null, '', 'Ms Lee')).not.toHaveProperty('moderation');
  });

  it('makes the teacher’s mark the one every figure uses', () => {
    const m = moderate(attempt('s1', 'p1', 6, 6), 3, '', 'Ms Lee');
    expect(markOf(m)).toBe(3);
    expect(shareOfAttempt(m)).toBeCloseTo(0.5);
    expect(buildVerbRows([m])[0].share).toBeCloseTo(0.5);
  });
});

describe('bandOf', () => {
  it('uses the app’s band rule for the question', () => {
    const a = attempt('s1', 'missing', 0, 8, { verb: 'EVALUATE' as ClassAttempt['verb'] });
    const tier = getPromptTermInfo({ verb: 'EVALUATE', totalMarks: 8 }).tier;
    expect(bandOf(a, 6, new Map())).toBe(getBandForMark(6, 8, tier));
  });
});

describe('moderationQueue', () => {
  it('lists unmoderated latest answers, AI-leaning work and extended responses first', () => {
    const short = attempt('s1', 'p1', 2, 3);
    const long = attempt('s1', 'p2', 5, 8);
    const leaning = attempt('s2', 'p1', 3, 3, { assisted: true });
    const done = moderate(attempt('s2', 'p2', 4, 8), 4, '', 'Ms Lee');
    const offRoll = attempt('gone', 'p1', 1, 3);
    const queue = moderationQueue([short, long, leaning, done, offRoll], students);
    expect(queue.map((q) => q.attempt.id)).toEqual([leaning.id, long.id, short.id]);
    expect(queue[0].reasons).toEqual(['Reused wording from AI feedback']);
    expect(queue[1].reasons).toEqual(['Extended response, 8 marks']);
    expect(queue[0].student.name).toBe('Ben');
  });
});

describe('agreementSummary and describeGap', () => {
  it('counts agreement and the mean gap', () => {
    const rows = [
      moderate(attempt('s1', 'p1', 5, 6), 4, '', 'T'),
      moderate(attempt('s1', 'p2', 6, 8), 4, '', 'T'),
      moderate(attempt('s2', 'p1', 3, 6), 3, '', 'T'),
      attempt('s2', 'p2', 3, 8),
    ];
    const summary = agreementSummary(rows, students);
    expect(summary).toMatchObject({ answers: 4, moderated: 3, agreed: 1, lowered: 2, raised: 0 });
    expect(summary.meanGap).toBeCloseTo(1);
    expect(describeGap(summary)).toBe('The AI gave 1.0 mark more than you on average.');
  });

  it('says what to do before anything is moderated', () => {
    const summary = agreementSummary([attempt('s1', 'p1', 2, 6)], students);
    expect(describeGap(summary)).toMatch(/Moderate a few answers/);
    const raised = agreementSummary([moderate(attempt('s1', 'p1', 2, 6), 4, '', 'T')], students);
    expect(describeGap(raised)).toBe('The AI gave 2.0 marks fewer than you on average.');
  });
});
