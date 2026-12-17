import { describe, it, expect } from 'vitest';
import type { Course, EvaluationResult, Prompt } from '../../types';
import type { JournalAttempt } from '../../services/attemptJournal';
import type { ClassRecord } from '../../utils/classRecords';
import {
  WORK_PACK_KIND,
  buildWorkPack,
  matchStudent,
  mergeWorkPack,
  parseWorkPack,
  workPackFileName,
} from '../../utils/workPack';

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
              prompts: [
                {
                  id: 'p1',
                  question: 'Explain secure design.',
                  verb: 'EXPLAIN',
                  totalMarks: 6,
                  linkedOutcomes: ['SE-12-01'],
                } as Prompt,
              ],
            },
          ],
        },
      ],
    },
  ],
} as unknown as Course;

const journal = (id: string, promptId: string): JournalAttempt => ({
  id,
  owner: 'local',
  promptId,
  at: '2026-12-01T10:00:00.000Z',
  attemptNumber: 1,
  draft: 'My answer',
  wordCount: 2,
  totalMarks: 6,
  verb: 'EXPLAIN' as JournalAttempt['verb'],
  result: {
    overallMark: 4,
    overallBand: 4,
    overallFeedback: 'Good',
    strengths: [],
    improvements: [],
    criteria: [],
  } as unknown as EvaluationResult,
  assisted: false,
  aiShare: 0,
});

const NOW = new Date('2026-12-02T09:00:00.000Z');

describe('buildWorkPack', () => {
  it('drops the device owner and records where each question sat', () => {
    const pack = buildWorkPack(
      [journal('a1', 'p1'), journal('a2', 'gone')],
      [course],
      { name: ' Ava Lee ', username: 'ava' },
      NOW
    );
    expect(pack.kind).toBe(WORK_PACK_KIND);
    expect(pack.student).toEqual({ name: 'Ava Lee', username: 'ava' });
    expect(pack.attempts[0]).not.toHaveProperty('owner');
    expect(pack.attempts[0].snapshot).toEqual({
      question: 'Explain secure design.',
      courseName: 'Software Engineering',
      topicName: 'Secure software',
      dotPoint: 'security by design',
      outcomes: ['SE-12-01'],
    });
    expect(pack.attempts[1].snapshot).toBeUndefined();
    expect(workPackFileName(pack)).toBe('band6-work-ava-lee-2026-12-02.json');
  });
});

describe('parseWorkPack', () => {
  const good = JSON.stringify(buildWorkPack([journal('a1', 'p1')], [course], { name: 'Ava' }, NOW));

  it('reads a pack it wrote', () => {
    const { pack, error } = parseWorkPack(good);
    expect(error).toBeNull();
    expect(pack?.attempts).toHaveLength(1);
  });

  it('says plainly why a file is not a pack', () => {
    expect(parseWorkPack('not json').error).toMatch(/could not be read/);
    expect(parseWorkPack('{"kind":"other"}').error).toMatch(/not a Band 6 Writing work pack/);
    expect(parseWorkPack(JSON.stringify({ kind: WORK_PACK_KIND, version: 99 })).error).toMatch(
      /newer version/
    );
    expect(
      parseWorkPack(JSON.stringify({ kind: WORK_PACK_KIND, version: 1, attempts: 'x' })).error
    ).toMatch(/damaged/);
  });
});

describe('matchStudent and mergeWorkPack', () => {
  const record: ClassRecord = {
    id: 'k1',
    ownerId: 'teacher',
    name: '12 SE',
    courseIds: ['c1'],
    students: [
      { id: 's1', name: 'Ava  Lee' },
      { id: 's2', name: 'Ben', username: 'ben01' },
    ],
    createdAt: NOW.toISOString(),
  };

  it('matches by account name first, then by name', () => {
    expect(matchStudent(record.students, { name: 'Someone', username: 'ben01' })?.id).toBe('s2');
    expect(matchStudent(record.students, { name: 'ava lee' })?.id).toBe('s1');
    expect(matchStudent(record.students, { name: 'Cy' })).toBeNull();
  });

  it('adds new answers to a known student and skips ones already in', () => {
    const pack = buildWorkPack(
      [journal('a1', 'p1'), journal('a2', 'p1')],
      [course],
      { name: 'Ava Lee' },
      NOW
    );
    const merged = mergeWorkPack(record, new Set(['a1']), pack, () => 'new');
    expect(merged.addedToRoll).toBe(false);
    expect(merged.record).toBe(record);
    expect(merged.skipped).toBe(1);
    expect(merged.attempts).toHaveLength(1);
    expect(merged.attempts[0]).toMatchObject({
      id: 'a2',
      owner: 's1',
      studentId: 's1',
      classId: 'k1',
    });
  });

  it('keeps two accounts with the same name on separate roll entries', () => {
    const packFor = (username: string, attemptId: string) =>
      buildWorkPack([journal(attemptId, 'p1')], [course], { name: 'Ava Lee', username }, NOW);
    const first = mergeWorkPack(record, new Set(), packFor('ava1', 'a1'), () => 'new');
    expect(first.student).toMatchObject({ id: 's1', username: 'ava1' });

    const second = mergeWorkPack(first.record, new Set(), packFor('ava2', 'a2'), () => 's3');
    expect(second.attempts[0].studentId).toBe('s3');
    expect(second.record.students).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 's1', username: 'ava1' }),
        expect.objectContaining({ id: 's3', username: 'ava2' }),
      ])
    );
    expect(matchStudent(second.record.students, { name: 'Ava Lee' })).toBeNull();
  });

  it('puts an unknown student on the roll', () => {
    const pack = buildWorkPack(
      [journal('a3', 'p1')],
      [course],
      { name: 'Cy', username: 'cy' },
      NOW
    );
    const merged = mergeWorkPack(record, new Set(), pack, () => 's9');
    expect(merged.addedToRoll).toBe(true);
    expect(merged.student).toEqual({ id: 's9', name: 'Cy', username: 'cy' });
    expect(merged.record.students).toHaveLength(3);
    expect(merged.attempts[0].studentId).toBe('s9');
  });
});
