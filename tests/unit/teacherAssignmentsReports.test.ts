import { describe, it, expect } from 'vitest';
import type { Course, EvaluationCriterion, EvaluationResult, Prompt } from '../../types';
import {
  buildClassOverview,
  dueTime,
  indexQuestions,
  overdueFor,
  type Assignment,
  type ClassAttempt,
  type ClassRecord,
} from '../../utils/classRecords';
import { assignmentProgress, describeDue, makeAssignment } from '../../utils/assignments';
import { revisionPlan, revisionPlanText } from '../../utils/revisionPlan';
import {
  answersCsv,
  classReportHtml,
  classResultsCsv,
  reportFileName,
} from '../../utils/classReport';
import { csvCell } from '../../utils/csv';
import { moderate } from '../../utils/moderation';

const NOW = new Date(2026, 11, 10, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

const prompt = (id: string, verb: string, totalMarks: number): Prompt =>
  ({ id, question: `Question ${id}`, verb, totalMarks, linkedOutcomes: [] }) as unknown as Prompt;

const course: Course = {
  id: 'c1',
  name: 'Software Engineering',
  outcomes: [],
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
              prompts: [prompt('p1', 'EXPLAIN', 6), prompt('p2', 'EVALUATE', 10)],
            },
            {
              id: 'd2',
              description: 'privacy by design',
              prompts: [prompt('p3', 'DEFINE', 2), prompt('p4', 'EXPLAIN', 4)],
            },
            { id: 'd3', description: 'testing', prompts: [prompt('p5', 'DESCRIBE', 3)] },
          ],
        },
      ],
    },
  ],
} as unknown as Course;

const crit = (criterion: string, mark: number, maxMark: number) =>
  ({ criterion, mark, maxMark, feedback: '' }) as EvaluationCriterion;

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
  at: new Date(NOW - DAY + n * 1000).toISOString(),
  attemptNumber: 1,
  draft: 'My answer',
  wordCount: 2,
  totalMarks,
  verb: 'EXPLAIN' as ClassAttempt['verb'],
  result: {
    overallMark: mark,
    overallBand: 3,
    overallFeedback: '',
    strengths: [],
    improvements: [],
    criteria: [crit('Uses a specific example', Math.min(mark, 2), 2)],
  } as unknown as EvaluationResult,
  assisted: false,
  aiShare: 0,
  ...extra,
});

const homework: Assignment = {
  id: 'h1',
  title: 'Week 6 homework',
  promptIds: ['p1', 'p3'],
  dueOn: '2026-12-05',
  createdAt: new Date(NOW - 10 * DAY).toISOString(),
};

const record: ClassRecord = {
  id: 'k1',
  ownerId: 'teacher',
  name: '12 SE',
  courseIds: ['c1'],
  students: [
    { id: 's1', name: 'Ava', username: 'ava' },
    { id: 's2', name: 'Ben' },
    { id: 's3', name: '=Cy' },
  ],
  createdAt: new Date(NOW - 30 * DAY).toISOString(),
  assignments: [homework],
};

const attempts = [
  attempt('s1', 'p1', 5, 6),
  attempt('s1', 'p3', 2, 2),
  attempt('s2', 'p1', 2, 6, { verb: 'EXPLAIN' as ClassAttempt['verb'] }),
];

describe('assignments', () => {
  it('reads the due date as the end of that day', () => {
    expect(dueTime('2026-12-05')).toBe(new Date(2026, 11, 5, 23, 59, 59, 999).getTime());
    expect(describeDue('2026-12-05', NOW)).toMatch(/^Was due /);
    expect(describeDue('2026-12-10', NOW)).toBe('Due today');
    expect(describeDue(undefined, NOW)).toBe('No due date');
  });

  it('tracks who has finished, started or not begun', () => {
    const p = assignmentProgress(homework, record.students, attempts, NOW);
    expect(p).toMatchObject({ complete: 1, started: 1, notStarted: 1, overdue: 2, pastDue: true });
    expect(p.rows.map((r) => r.status)).toEqual(['not-started', 'started', 'complete']);
    expect(p.rows.find((r) => r.student.id === 's1')?.share).toBeCloseTo((5 / 6 + 1) / 2);
  });

  it('flags overdue work in the class overview', () => {
    expect(overdueFor([homework], attempts.slice(0, 2), NOW)).toEqual([]);
    const overview = buildClassOverview(record, attempts, [course], NOW);
    const ben = overview.students.find((s) => s.student.id === 's2')!;
    expect(ben.flags.map((f) => f.kind)).toContain('overdue');
    expect(ben.flags.find((f) => f.kind === 'overdue')?.detail).toMatch(/Week 6 homework/);
  });

  it('checks a new assignment before making it', () => {
    expect(makeAssignment({ title: ' ', promptIds: ['p1'] }, 'x').error).toMatch(/name/);
    expect(makeAssignment({ title: 'Set', promptIds: [] }, 'x').error).toMatch(/question/);
    expect(makeAssignment({ title: 'Set', promptIds: ['p1'], dueOn: 'soon' }, 'x').error).toMatch(
      /not a date/
    );
    const made = makeAssignment(
      { title: ' Set ', promptIds: ['p1', 'p1', 'p2'], dueOn: '2026-12-20' },
      'x',
      new Date(NOW)
    );
    expect(made.assignment).toMatchObject({ id: 'x', title: 'Set', promptIds: ['p1', 'p2'] });
  });
});

describe('revisionPlan', () => {
  it('suggests unanswered questions on weak dot points, then untouched ones', () => {
    const mine = [attempt('s2', 'p1', 2, 6)];
    const plan = revisionPlan(mine, [course]);
    expect(plan.tryNext.map((q) => q.prompt.id)).toEqual(['p2', 'p4', 'p5']);
    expect(plan.tryNext[0].reason).toBe('33% of the marks on this dot point so far');
    expect(plan.tryNext[1].reason).toBe('Not practised yet');
    expect(plan.advice.length).toBeGreaterThan(0);
    const text = revisionPlanText('Ben', plan);
    expect(text).toMatch(/^Revision plan for Ben/);
    expect(text).toMatch(/Question p2 \(Secure software, 10 marks\)/);
  });

  it('skips dot points the student already does well on, using the teacher’s mark', () => {
    const strong = moderate(attempt('s1', 'p1', 2, 6), 6, '', 'T');
    const plan = revisionPlan([strong], [course]);
    expect(plan.tryNext.map((q) => q.prompt.id)).not.toContain('p2');
  });

  it('prefers the student’s weakest command verb within a dot point', () => {
    const mine = [
      attempt('s2', 'p3', 0, 2, { verb: 'DEFINE' as ClassAttempt['verb'] }),
      attempt('s2', 'p1', 1, 6, { verb: 'EXPLAIN' as ClassAttempt['verb'] }),
    ];
    const plan = revisionPlan(mine, [course]);
    expect(plan.tryNext[0].prompt.id).toBe('p4');
  });
});

describe('class reports', () => {
  const places = indexQuestions([course]);

  it('escapes CSV cells and keeps formulas out', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, "b"')).toBe('"a, ""b"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell(-3)).toBe('-3');
    expect(csvCell(null)).toBe('');
  });

  it('writes one row per student with assignment progress', () => {
    const overview = buildClassOverview(record, attempts, [course], NOW);
    const csv = classResultsCsv(record, overview, attempts, NOW);
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toMatch(/^Student,Account name,Answers marked/);
    expect(lines[0]).toMatch(/Week 6 homework \(questions done of 2\)/);
    expect(lines).toHaveLength(4);
    expect(lines.find((l) => l.startsWith('Ava'))).toMatch(/^Ava,ava,2,2,92,0,/);
    expect(lines.some((l) => l.startsWith("'=Cy"))).toBe(true);
  });

  it('lists every answer with the AI mark, the teacher’s and the one used', () => {
    const moderated = [moderate(attempts[0], 4, 'Thin example', 'T'), ...attempts.slice(1)];
    const csv = answersCsv(record, moderated, places);
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('Ava');
    expect(lines[1]).toContain('Secure software,security by design,Question p1,Explain,6,5,4,4,');
    expect(lines[1]).toMatch(/Thin example$/);
  });

  it('builds a printable report with the figures and escaped names', () => {
    const overview = buildClassOverview(record, attempts, [course], NOW);
    const html = classReportHtml(record, overview, attempts, 'Ms <Lee>', NOW);
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('Prepared by Ms &lt;Lee&gt;');
    expect(html).toContain('Week 6 homework');
    expect(html).toContain('Syllabus coverage');
    expect(html).not.toContain('<Lee>');
  });

  it('prints for A4 with the privacy line and page count on every page', () => {
    const overview = buildClassOverview(record, attempts, [course], NOW);
    const html = classReportHtml(record, overview, attempts, 'Ms Lee', NOW);
    expect(html).toContain('size: A4;');
    expect(html).toContain(
      "Contains student names. Handle in line with your school's privacy policy."
    );
    expect(html).toContain('counter(page) " of " counter(pages)');
    // Print keeps the colours that carry the table heads, the strip and the demo note.
    expect(html).toContain('print-color-adjust: exact');
  });

  it('puts figures on the right and the six band colours under the letterhead', () => {
    const overview = buildClassOverview(record, attempts, [course], NOW);
    const html = classReportHtml(record, overview, attempts, 'Ms Lee', NOW);
    expect(html).toMatch(/<th class="num">Answers<\/th>/);
    expect(html).toMatch(/<td class="num">\d+<\/td>/);
    expect(html).toContain('<table class="names">');
    expect(html).toContain('<dl class="stats">');
    expect(html).toContain('<div class="strip"');
    for (const hex of ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#a855f7']) {
      expect(html).toContain(`background:${hex}`);
    }
  });

  it('keeps the mark inline so a saved report still shows it', () => {
    const overview = buildClassOverview(record, attempts, [course], NOW);
    const html = classReportHtml(record, overview, attempts, 'Ms Lee', NOW);
    expect(html).toContain('<svg class="mark"');
    expect(html).not.toMatch(/<img\b/i);
  });

  it('names report files safely', () => {
    expect(reportFileName(record, 'results', 'csv', new Date(NOW))).toBe(
      '12-se-results-2026-12-10.csv'
    );
  });
});
