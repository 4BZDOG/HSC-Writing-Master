import { describe, it, expect } from 'vitest';
import type { Course } from '../../types';
import {
  applyDraftAdoptions,
  baseFromRecord,
  baseToRecord,
  collectLocalDrafts,
  planDraftSync,
  type AccountDraft,
  type LocalDraft,
  type SyncBase,
} from '../../utils/draftSync';

const account = (rev: number, text: string, elapsed = 0): AccountDraft => ({
  rev,
  text,
  elapsed,
  updatedAt: '2026-12-22T06:00:00Z',
});

const local = (text: string, elapsed = 0): LocalDraft => ({ text, elapsed });

const base = (rev: number, text: string, elapsed = 0): SyncBase =>
  new Map([['q1', { rev, text, elapsed }]]);

const plan = (here: LocalDraft | null, known: SyncBase, there: AccountDraft | null) =>
  planDraftSync(
    here ? new Map([['q1', here]]) : new Map(),
    known,
    there ? new Map([['q1', there]]) : new Map()
  );

describe('planDraftSync: a question with no account copy yet', () => {
  it('starts an account copy from text typed on this device', () => {
    const p = plan(local('Draft words', 40), new Map(), null);
    expect(p.pushes.get('q1')).toEqual({ text: 'Draft words', elapsed: 40, baseRev: 0 });
  });

  it('does not create a copy for time alone', () => {
    const p = plan(local('', 300), new Map(), null);
    expect(p.pushes.size).toBe(0);
  });
});

describe('planDraftSync: the account has not moved since this device last saw it', () => {
  it('sends a change made on this device, against the revision it saw', () => {
    const p = plan(local('Typed here'), base(2, 'Old'), account(2, 'Old'));
    expect(p.pushes.get('q1')).toEqual({ text: 'Typed here', elapsed: 0, baseRev: 2 });
    expect(p.conflicts.size).toBe(0);
  });

  it('sends time that has gone up on this device, even with the same text', () => {
    const p = plan(local('Same', 90), base(2, 'Same', 60), account(2, 'Same', 60));
    expect(p.pushes.get('q1')?.elapsed).toBe(90);
  });

  it('does nothing when this device and the account already agree', () => {
    const p = plan(local('Same', 60), base(2, 'Same', 60), account(2, 'Same', 60));
    expect(p.pushes.size).toBe(0);
    expect(p.adopt.size).toBe(0);
  });

  it('takes a larger total from the account, and never gives time back', () => {
    const p = plan(local('Same', 30), base(2, 'Same', 30), account(2, 'Same', 75));
    expect(p.adopt.get('q1')).toEqual({ text: 'Same', elapsed: 75, expect: 'Same' });
    expect(p.pushes.size).toBe(0);
  });
});

describe('planDraftSync: the account moved on, and this device has not typed in the text', () => {
  it('takes the account text, so a second device picks up the response', () => {
    const p = plan(local('Old'), base(2, 'Old'), account(3, 'Written on the phone', 120));
    expect(p.adopt.get('q1')).toEqual({
      text: 'Written on the phone',
      elapsed: 120,
      expect: 'Old',
    });
    expect(p.pushes.size).toBe(0);
    expect(p.conflicts.size).toBe(0);
  });

  it('takes the account text for a device that has never seen the question', () => {
    const p = plan(null, new Map(), account(1, 'From the other device', 20));
    expect(p.adopt.get('q1')).toEqual({
      text: 'From the other device',
      elapsed: 20,
      expect: '',
    });
  });

  it('keeps the larger time even when the text is taken from the account', () => {
    const p = plan(local('Old', 500), base(2, 'Old', 400), account(3, 'Newer', 200));
    expect(p.adopt.get('q1')?.elapsed).toBe(500);
  });
});

describe('planDraftSync: both devices changed the response', () => {
  it('reports a conflict, and sends nothing, when the texts differ', () => {
    const p = plan(local('Typed here'), base(2, 'Old'), account(3, 'Typed there'));
    expect(p.conflicts.get('q1')?.text).toBe('Typed there');
    expect(p.pushes.size).toBe(0);
    expect(p.adopt.size).toBe(0);
  });

  it('reports a conflict for a device with unsynced text that the account already holds differently', () => {
    const p = plan(local('Offline words'), new Map(), account(1, 'Words from home'));
    expect(p.conflicts.get('q1')?.rev).toBe(1);
  });

  it('moves the base forward when both devices hold the same text', () => {
    const p = plan(local('Same words', 40), base(2, 'Old', 10), account(3, 'Same words', 40));
    expect(p.catchUp.get('q1')).toEqual({ rev: 3, text: 'Same words', elapsed: 40 });
    expect(p.conflicts.size).toBe(0);
  });
});

describe('applyDraftAdoptions', () => {
  const library = (draft: string | undefined, elapsed?: number): Course[] => [
    {
      id: 'c',
      name: 'C',
      outcomes: [],
      topics: [
        {
          id: 't',
          name: 'T',
          subTopics: [
            {
              id: 's',
              name: 'S',
              dotPoints: [
                {
                  id: 'd',
                  description: 'D',
                  prompts: [
                    {
                      id: 'q1',
                      question: 'Q',
                      totalMarks: 4,
                      userDraft: draft,
                      draftElapsedSeconds: elapsed,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as Course[][number],
  ];

  const prompt = (courses: Course[]) =>
    courses[0].topics[0].subTopics[0].dotPoints[0].prompts[0] as unknown as {
      userDraft?: string;
      draftElapsedSeconds?: number;
    };

  it('writes the account text where the library still holds the expected text', () => {
    const courses = library('Old', 10);
    const changed = applyDraftAdoptions(
      courses,
      new Map([['q1', { text: 'New', elapsed: 10, expect: 'Old' }]])
    );
    expect(prompt(courses).userDraft).toBe('New');
    expect(changed.get('q1')).toEqual({ from: 'Old', to: 'New' });
  });

  it('keeps words typed since the plan was made, but still takes the larger time', () => {
    const courses = library('Typed since', 10);
    const changed = applyDraftAdoptions(
      courses,
      new Map([['q1', { text: 'New', elapsed: 50, expect: 'Old' }]])
    );
    expect(prompt(courses).userDraft).toBe('Typed since');
    expect(prompt(courses).draftElapsedSeconds).toBe(50);
    expect(changed.size).toBe(0);
  });

  it('treats a question with no draft as an empty one', () => {
    const courses = library(undefined);
    applyDraftAdoptions(courses, new Map([['q1', { text: 'First', elapsed: 0, expect: '' }]]));
    expect(prompt(courses).userDraft).toBe('First');
  });
});

describe('a draft that is missing from this library', () => {
  it('is taken back from the account, not sent as an empty response', () => {
    const p = plan(null, base(2, 'An hour of work', 60), account(2, 'An hour of work', 60));
    expect(p.pushes.size).toBe(0);
    expect(p.adopt.get('q1')?.text).toBe('An hour of work');
  });

  it('is not a conflict when the account has moved on', () => {
    const p = plan(null, base(2, 'Old'), account(3, 'Newer'));
    expect(p.conflicts.size).toBe(0);
    expect(p.adopt.get('q1')?.text).toBe('Newer');
  });

  it('is told apart from a response the student cleared', () => {
    const p = plan(local(''), base(2, 'Old'), account(2, 'Old'));
    expect(p.pushes.get('q1')).toEqual({ text: '', elapsed: 0, baseRev: 2 });
  });
});

describe('collectLocalDrafts', () => {
  it('lists questions with a draft or with time, and skips the rest', () => {
    const courses = [
      {
        id: 'c',
        name: 'C',
        outcomes: [],
        topics: [
          {
            id: 't',
            name: 'T',
            subTopics: [
              {
                id: 's',
                name: 'S',
                dotPoints: [
                  {
                    id: 'd',
                    description: 'D',
                    prompts: [
                      { id: 'typed', question: 'Q', totalMarks: 2, userDraft: 'Words' },
                      { id: 'timed', question: 'Q', totalMarks: 2, draftElapsedSeconds: 30 },
                      { id: 'untouched', question: 'Q', totalMarks: 2 },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ] as unknown as Course[];

    const drafts = collectLocalDrafts(courses);
    expect([...drafts.keys()].sort()).toEqual(['timed', 'typed']);
    expect(drafts.get('timed')).toEqual({ text: '', elapsed: 30, missing: true });
  });
});

describe('the stored base', () => {
  it('round-trips through its stored form', () => {
    const original: SyncBase = new Map([['q1', { rev: 4, text: 'Kept', elapsed: 12 }]]);
    expect(baseFromRecord(baseToRecord(original))).toEqual(original);
  });

  it('drops malformed entries rather than trusting them', () => {
    const restored = baseFromRecord({
      good: { rev: 1, text: 'ok', elapsed: 0 },
      noRev: { text: 'x', elapsed: 0 },
      fractional: { rev: 1.5, text: 'x', elapsed: 0 },
      negativeTime: { rev: 1, text: 'x', elapsed: -4 },
      notAnObject: 'nope',
    });
    expect([...restored.keys()]).toEqual(['good']);
    expect(baseFromRecord(undefined).size).toBe(0);
  });
});
