import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  recordAttempt,
  listAttempts,
  listAllAttempts,
  discardJournal,
  subscribeJournal,
  notifyJournal,
  resetJournalForTests,
  MAX_PER_PROMPT,
  type JournalAttempt,
} from '../../services/attemptJournal';
import type { EvaluationResult } from '../../types';

// jsdom has no IndexedDB, so this exercises the in-memory fallback the journal
// uses wherever IndexedDB will not open.
const result = (overallMark: number): EvaluationResult =>
  ({
    overallMark,
    overallBand: overallMark,
    overallFeedback: '',
    strengths: [],
    improvements: [],
    criteria: [],
  }) as unknown as EvaluationResult;

let n = 0;
const attempt = (
  owner: string,
  promptId: string,
  mark: number
): Omit<JournalAttempt, 'attemptNumber'> => ({
  id: `a${++n}`,
  owner,
  promptId,
  at: new Date(2026, 0, 1, 0, n).toISOString(),
  draft: `draft ${n}`,
  wordCount: 2,
  totalMarks: 6,
  verb: 'EXPLAIN' as JournalAttempt['verb'],
  result: result(mark),
  assisted: false,
  aiShare: 0,
});

describe('attemptJournal (memory fallback)', () => {
  beforeEach(() => {
    resetJournalForTests();
    n = 0;
  });

  it('numbers attempts per question and lists them oldest first', async () => {
    await recordAttempt(attempt('u1', 'p1', 3));
    await recordAttempt(attempt('u1', 'p2', 1));
    const second = await recordAttempt(attempt('u1', 'p1', 5));
    expect(second?.attemptNumber).toBe(2);
    const rows = await listAttempts('u1', 'p1');
    expect(rows.map((r) => r.result.overallMark)).toEqual([3, 5]);
    expect(rows.map((r) => r.draft)).toEqual(['draft 1', 'draft 3']);
    expect(await listAllAttempts('u1')).toHaveLength(3);
  });

  it('assigns concurrent attempts distinct numbers and keeps duplicate writes idempotent', async () => {
    const first = attempt('u1', 'p1', 3);
    const second = attempt('u1', 'p1', 4);
    await Promise.all([recordAttempt(first), recordAttempt(second), recordAttempt(first)]);
    const rows = await listAttempts('u1', 'p1');
    expect(rows.map((row) => row.attemptNumber)).toEqual([1, 2]);
    expect(rows.map((row) => row.id)).toEqual([first.id, second.id]);
  });

  it('keeps owners apart and discards one owner only', async () => {
    await recordAttempt(attempt('u1', 'p1', 3));
    await recordAttempt(attempt('u2', 'p1', 4));
    await discardJournal('u1');
    expect(await listAllAttempts('u1')).toEqual([]);
    expect(await listAllAttempts('u2')).toHaveLength(1);
  });

  it('keeps the first attempt and the newest when over the cap', async () => {
    for (let i = 0; i < MAX_PER_PROMPT + 3; i++) await recordAttempt(attempt('u1', 'p1', i % 7));
    const rows = await listAttempts('u1', 'p1');
    expect(rows).toHaveLength(MAX_PER_PROMPT);
    expect(rows[0].attemptNumber).toBe(1);
    expect(rows[rows.length - 1].attemptNumber).toBe(MAX_PER_PROMPT + 3);
  });

  it('tells subscribers which question changed', () => {
    const listener = vi.fn();
    const off = subscribeJournal(listener);
    notifyJournal('u1', 'p1');
    off();
    notifyJournal('u1', 'p2');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('u1', 'p1');
  });
});
