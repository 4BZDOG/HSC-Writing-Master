import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { Course, EvaluationResult, Prompt, SampleAnswer } from '../../types';
import { MERGED_PROMPT_IDS } from '../../data/mergedPromptIds';
import { canonicalPromptId, mergedInto } from '../../utils/mergedPrompts';
import { remapMergedAttempts, type JournalAttempt } from '../../services/attemptJournal';
import { carryPersonalFields } from '../../utils/shippedCourseStamp';
import { WORK_PACK_KIND, parseWorkPack } from '../../utils/workPack';

/**
 * English questions set once for each prescribed text are held as one question.
 * Work saved on a removed question id follows it to the question that stands for it.
 */

const ids = (file: string): Set<string> => {
  const [course] = JSON.parse(
    readFileSync(join(process.cwd(), 'public/courseData', file), 'utf8')
  ) as Course[];
  return new Set(
    course.topics.flatMap((t) =>
      t.subTopics.flatMap((st) => st.dotPoints.flatMap((dp) => dp.prompts.map((p) => p.id)))
    )
  );
};

describe('the merged question list', () => {
  const shipped = new Set([...ids('HSCEnglishStandard.json'), ...ids('HSCEnglishAdvanced.json')]);

  it('points every removed question at one the library still holds', () => {
    expect(Object.keys(MERGED_PROMPT_IDS).length).toBe(69);
    for (const [old, now] of Object.entries(MERGED_PROMPT_IDS)) {
      expect(shipped.has(old), old).toBe(false);
      expect(shipped.has(now), now).toBe(true);
    }
  });

  it('leaves every other id as it is', () => {
    expect(canonicalPromptId('prompt-ea-96')).toBe('prompt-ea-95');
    expect(canonicalPromptId('prompt-ea-95')).toBe('prompt-ea-95');
    expect(canonicalPromptId('p1')).toBe('p1');
    expect(mergedInto('prompt-en-172')).toEqual([
      'prompt-en-173',
      'prompt-en-174',
      'prompt-en-175',
      'prompt-en-176',
      'prompt-en-177',
    ]);
  });
});

const result = { overallMark: 4 } as unknown as EvaluationResult;
const attempt = (
  id: string,
  promptId: string,
  at: string,
  attemptNumber: number,
  owner = 'local'
): JournalAttempt => ({
  id,
  owner,
  promptId,
  at,
  attemptNumber,
  draft: id,
  wordCount: 1,
  totalMarks: 20,
  verb: 'EVALUATE' as JournalAttempt['verb'],
  result,
  assisted: false,
  aiShare: 0,
});

describe('moving journal attempts onto the merged question', () => {
  it('moves attempts and numbers them again in the order they were marked', () => {
    const rows = [
      attempt('a', 'prompt-en-172', '2026-12-01T10:00:00Z', 1),
      attempt('b', 'prompt-en-174', '2026-12-01T09:00:00Z', 1),
      attempt('c', 'prompt-en-174', '2026-12-01T11:00:00Z', 2),
      attempt('d', 'prompt-en-174', '2026-12-01T08:00:00Z', 1, 'someone-else'),
      attempt('e', 'prompt-se-1', '2026-12-01T08:00:00Z', 1),
    ];
    const changed = new Map(remapMergedAttempts(rows).map((r) => [r.id, r]));

    expect(changed.get('b')).toMatchObject({ promptId: 'prompt-en-172', attemptNumber: 1 });
    expect(changed.get('a')).toMatchObject({ promptId: 'prompt-en-172', attemptNumber: 2 });
    expect(changed.get('c')).toMatchObject({ promptId: 'prompt-en-172', attemptNumber: 3 });
    expect(changed.get('d')).toMatchObject({ promptId: 'prompt-en-172', attemptNumber: 1 });
    expect(changed.has('e')).toBe(false);
  });

  it('changes nothing when no attempt is on a removed question', () => {
    expect(remapMergedAttempts([attempt('a', 'prompt-en-172', '2026-12-01T10:00:00Z', 1)])).toEqual(
      []
    );
  });
});

const englishCourse = (prompts: Partial<Prompt>[]): Course =>
  ({
    id: 'english',
    name: 'English Standard',
    outcomes: [],
    topics: [
      {
        id: 't',
        name: 'Module A',
        subTopics: [
          {
            id: 's',
            name: 'Language, identity and culture',
            dotPoints: [
              {
                id: 'd',
                description: 'texts',
                prompts: prompts.map((p) => ({ question: 'Q', totalMarks: 20, ...p }) as Prompt),
              },
            ],
          },
        ],
      },
    ],
  }) as unknown as Course;

const promptsOf = (course: Course) => course.topics[0].subTopics[0].dotPoints[0].prompts;

describe('carrying drafts onto the merged question', () => {
  it('brings a draft from a removed question to the merged one', () => {
    const from = englishCourse([
      { id: 'prompt-en-172' },
      { id: 'prompt-en-174', userDraft: 'My draft on the poetry.', draftElapsedSeconds: 90 },
    ]);
    const to = englishCourse([{ id: 'prompt-en-172' }]);
    const { course, orphaned } = carryPersonalFields(from, to);
    expect(orphaned).toBe(false);
    expect(promptsOf(course)[0]).toMatchObject({
      userDraft: 'My draft on the poetry.',
      draftElapsedSeconds: 90,
    });
  });

  it('keeps the merged question’s own draft and leaves the other for the backup copy', () => {
    const mine: SampleAnswer = {
      id: 'mine',
      answer: 'x',
      mark: 15,
      savedAt: 1,
    } as unknown as SampleAnswer;
    const from = englishCourse([
      { id: 'prompt-en-172', userDraft: 'Draft on drama.' },
      { id: 'prompt-en-173', userDraft: 'Draft on film.', sampleAnswers: [mine] },
    ]);
    const to = englishCourse([{ id: 'prompt-en-172' }]);
    const { course, orphaned } = carryPersonalFields(from, to);
    expect(promptsOf(course)[0].userDraft).toBe('Draft on drama.');
    // The film draft has nowhere to land, so the backup copy keeps it; the saved sample still moves.
    expect(promptsOf(course)[0].sampleAnswers?.map((a) => a.id)).toEqual(['mine']);
    expect(orphaned).toBe(true);
  });
});

describe('reading a work pack saved before the merge', () => {
  it('files its attempts under the merged question', () => {
    const pack = {
      kind: WORK_PACK_KIND,
      version: 1,
      exportedAt: '2026-12-01T10:00:00Z',
      student: { name: 'Sam' },
      attempts: [
        {
          id: 'a1',
          promptId: 'prompt-ea-130',
          at: '2026-12-01T10:00:00Z',
          attemptNumber: 1,
          totalMarks: 20,
          result: { overallMark: 14, overallBand: 4 },
        },
      ],
    };
    const { pack: read } = parseWorkPack(JSON.stringify(pack));
    expect(read?.attempts[0].promptId).toBe('prompt-ea-127');
  });
});
