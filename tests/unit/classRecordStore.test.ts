import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  deleteClass,
  discardClassRecords,
  listClassAttempts,
  listClasses,
  putClassAttempts,
  resetClassRecordsForTests,
  saveClass,
  saveClassWithAttempts,
  subscribeClassRecords,
} from '../../services/classRecordStore';
import type { ClassAttempt, ClassRecord } from '../../utils/classRecords';
import type { EvaluationResult } from '../../types';

// jsdom has no IndexedDB, so this exercises the in-memory fallback.
const record = (id: string, ownerId: string, createdAt: string): ClassRecord => ({
  id,
  ownerId,
  name: id,
  courseIds: [],
  students: [{ id: 's1', name: 'Ava' }],
  createdAt,
});

const attempt = (id: string, classId: string, at: string): ClassAttempt => ({
  id,
  owner: 's1',
  classId,
  studentId: 's1',
  promptId: 'p1',
  at,
  attemptNumber: 1,
  draft: '',
  wordCount: 0,
  totalMarks: 6,
  verb: 'EXPLAIN' as ClassAttempt['verb'],
  result: { overallMark: 3, criteria: [] } as unknown as EvaluationResult,
  assisted: false,
  aiShare: 0,
});

describe('classRecordStore (memory fallback)', () => {
  beforeEach(() => resetClassRecordsForTests());

  it('lists a teacher’s classes newest first, and no one else’s', async () => {
    await saveClass(record('old', 't1', '2026-01-01T00:00:00Z'));
    await saveClass(record('new', 't1', '2026-06-01T00:00:00Z'));
    await saveClass(record('theirs', 't2', '2026-06-01T00:00:00Z'));
    expect((await listClasses('t1')).map((c) => c.id)).toEqual(['new', 'old']);
  });

  it('keeps the same answer separately in two classes', async () => {
    await saveClassWithAttempts(record('k1', 't1', '2026-01-01T00:00:00Z'), [
      attempt('a2', 'k1', '2026-02-02T00:00:00Z'),
      attempt('a1', 'k1', '2026-02-01T00:00:00Z'),
    ]);
    await putClassAttempts([attempt('a1', 'k2', '2026-02-01T00:00:00Z')]);
    const k1 = await listClassAttempts('k1');
    expect(k1.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(await listClassAttempts('k2')).toHaveLength(1);
  });

  it('tells listeners, and deletes a class with its answers', async () => {
    const listener = vi.fn();
    const stop = subscribeClassRecords(listener);
    await saveClassWithAttempts(record('k1', 't1', '2026-01-01T00:00:00Z'), [
      attempt('a1', 'k1', '2026-02-01T00:00:00Z'),
    ]);
    expect(listener).toHaveBeenCalled();
    await deleteClass('k1');
    expect(await listClasses('t1')).toEqual([]);
    expect(await listClassAttempts('k1')).toEqual([]);
    stop();
  });

  it('discards everything a teacher holds', async () => {
    await saveClassWithAttempts(record('k1', 't1', '2026-01-01T00:00:00Z'), [
      attempt('a1', 'k1', '2026-02-01T00:00:00Z'),
    ]);
    await saveClass(record('k2', 't2', '2026-01-01T00:00:00Z'));
    await discardClassRecords('t1');
    expect(await listClasses('t1')).toEqual([]);
    expect(await listClassAttempts('k1')).toEqual([]);
    expect(await listClasses('t2')).toHaveLength(1);
  });
});
