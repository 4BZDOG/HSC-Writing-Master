import { describe, it, expect, beforeEach } from 'vitest';
import { buildAuditTree, type TreeNode } from '../../components/admin/contentAudit/auditModel';
import {
  aiCallsFor,
  applyText,
  describeFixes,
  fixesSomething,
  planFix,
  sortRepair,
  totalFixes,
} from '../../components/admin/contentAudit/repairPlan';
import {
  isCurrent,
  isKept,
  keepWording,
  readSuggestions,
  textOf,
  writeSuggestions,
  type Suggestion,
} from '../../components/admin/contentAudit/suggestions';
import type { Course, Prompt } from '../../types';

/**
 * What Fix does is worked out from what is wrong with each question. These hold the two promises
 * the studio makes: words a person may have written are never replaced without being shown first,
 * and the AI is called only for what a rule cannot mend.
 */
const GUIDE = [
  '4 marks: Explains two causes in detail, linking each to its effect.',
  '3 marks: Explains one cause in detail and describes another.',
  '2 marks: Describes one cause.',
  '1 mark: Identifies a cause.',
].join('\n');

const TERMS = ['aggregate demand', 'inflation', 'wages', 'interest rates', 'exports', 'investment'];

const sound: Prompt = {
  id: 'q1',
  question: 'Explain why spending falls when households expect to lose income.',
  verb: 'EXPLAIN',
  totalMarks: 4,
  markingCriteria: GUIDE,
  keywords: TERMS,
  linkedOutcomes: ['EC-1'],
  sampleAnswers: [
    {
      id: 's1',
      band: 4,
      mark: 4,
      answer: 'An answer that is long enough to count as a real sample.',
      source: 'AI',
    },
  ],
} as unknown as Prompt;

const nodesOf = (prompts: Partial<Prompt>[], dotPoint = 'causes of changes in demand') => {
  const course = {
    id: 'c1',
    name: 'HSC Economics',
    outcomes: [{ code: 'EC-1', description: 'explains change' }],
    topics: [
      {
        id: 't1',
        name: 'Economy',
        subTopics: [
          {
            id: 'st1',
            name: 'Growth',
            dotPoints: [
              {
                id: 'dp1',
                description: dotPoint,
                prompts: prompts.map((p, i) => ({ ...sound, id: `q${i + 1}`, ...p })),
              },
            ],
          },
        ],
      },
    ],
  } as unknown as Course;
  const all: TreeNode[] = [];
  const walk = (n: TreeNode) => {
    all.push(n);
    n.children?.forEach(walk);
  };
  buildAuditTree([course]).forEach(walk);
  return all;
};
const questionNode = (over: Partial<Prompt> = {}, dotPoint?: string): TreeNode =>
  nodesOf([over], dotPoint).find((n) => n.type === 'prompt')!;

let seq = 0;
/** What is kept is remembered for the page, so each test uses its own question. */
const fresh = () => ({ id: `fresh-${++seq}` });

beforeEach(() => window.localStorage.clear());

describe('planFix', () => {
  it('leaves a sound question alone', () => {
    expect(fixesSomething(planFix(questionNode()))).toBe(false);
  });

  it('puts every fault of one question into one AI call, and a sample answer in a second', () => {
    const plan = planFix(
      questionNode({
        question: 'Define demand and explain how it changes.',
        verb: 'DEFINE',
        markingCriteria: '',
        keywords: [],
        linkedOutcomes: [],
        sampleAnswers: [],
      })
    );
    expect(plan.parts).toEqual(['wording', 'guide', 'terms', 'outcomes']);
    expect(plan.sample).toBe(true);
    expect(aiCallsFor(plan)).toBe(2);
    expect(plan.faults.join(' ')).toMatch(/goes on to ask the student to explain/);
  });

  it('mends a capital verb without AI', () => {
    const plan = planFix(
      questionNode({ question: 'EXPLAIN why spending falls when households expect less.' })
    );
    expect(plan.rules.question).toBe('Explain why spending falls when households expect less.');
    expect(aiCallsFor(plan)).toBe(0);
  });

  it('tells the AI what the last check and a reader said', () => {
    const plan = planFix(
      questionNode({
        ...fresh(),
        qualityScore: 40,
        qualityNotes: 'It asks for a list.',
        contentFlag: { status: 'open', reason: 'Two readings.' } as Prompt['contentFlag'],
      })
    );
    expect(plan.parts).toEqual(['wording']);
    expect(plan.faults).toEqual([
      'A check against the standard said: "It asks for a list."',
      'A reader reported it: "Two readings."',
    ]);
  });

  it('never proposes to reword a past HSC question', () => {
    const plan = planFix(
      questionNode({
        ...fresh(),
        isPastHSC: true,
        question: 'DEFINE demand and explain how it changes.',
        verb: 'DEFINE',
        qualityScore: 20,
        keywords: ['demand'],
        markingCriteria: '',
      })
    );
    // Its guide is missing, and that is a gap to fill rather than NESA's words to change.
    expect(plan.parts).toEqual(['guide']);
    expect(plan.rules).toEqual({});
    expect(plan.retag).toBeNull();
  });

  it('does not pay twice for a rewording that is waiting to be read, or was turned down', () => {
    const node = questionNode({
      ...fresh(),
      question: 'Define demand and explain how it changes.',
      verb: 'DEFINE',
    });
    expect(planFix(node).parts).toContain('wording');
    expect(planFix(node, null, true).parts).toEqual([]);

    keepWording(node.dataRef as Prompt);
    expect(isKept(node.dataRef as Prompt)).toBe(true);
    expect(planFix(node).parts).toEqual([]);
    // A later edit is a new wording, so it is checked again.
    expect(isKept({ ...(node.dataRef as Prompt), question: 'Another.' })).toBe(false);
  });

  it('does one kind of repair when that is what was asked for', () => {
    const node = questionNode({ markingCriteria: '', linkedOutcomes: [], sampleAnswers: [] });
    expect(planFix(node, 'outcomes').parts).toEqual(['outcomes']);
    expect(planFix(node, 'outcomes').sample).toBe(false);
    expect(planFix(node, 'samples').parts).toEqual([]);
  });
});

describe('what a run says it will do', () => {
  it('counts rows, repairs and AI calls', () => {
    const plans = nodesOf([
      { markingCriteria: '', linkedOutcomes: [] },
      { sampleAnswers: [] },
      {},
    ]).map((n) => planFix(n));
    const totals = totalFixes(plans);
    expect(totals.items).toBe(2);
    expect(totals.aiCalls).toBe(2);
    expect(describeFixes(totals)).toBe(
      '1 marking guide, 1 outcome link and 1 sample answer: about 2 AI calls'
    );
  });

  it('says when no AI is needed, and nothing when there is nothing to do', () => {
    const plan = planFix(questionNode({ question: 'EXPLAIN why spending falls in a recession.' }));
    expect(describeFixes(totalFixes([plan]))).toBe('1 rewording: no AI needed');
    expect(describeFixes(totalFixes([planFix(questionNode())]))).toBe('');
  });
});

describe('sortRepair — a gap is filled, a change waits', () => {
  const node = questionNode({ markingCriteria: '', keywords: ['demand'], linkedOutcomes: [] });
  const prompt = node.dataRef as Prompt;

  it('saves what was missing straight away', () => {
    const { save, suggestion } = sortRepair(
      prompt,
      planFix(node),
      { markingCriteria: GUIDE, keywords: ['inflation'], linkedOutcomes: ['EC-1'], reasons: [] },
      node.dotPointText
    );
    expect(save.markingCriteria).toBe(GUIDE);
    expect(save.linkedOutcomes).toEqual(['EC-1']);
    // Added to, never replaced.
    expect(save.keywords).toEqual(['demand', 'inflation']);
    expect(suggestion).toBeNull();
  });

  it('proposes new wording and a replaced guide, and says what is still wrong', () => {
    const written = { ...prompt, markingCriteria: '4 marks: x' };
    const { save, suggestion } = sortRepair(
      written,
      planFix(node),
      {
        question: 'Explain how the extract shows demand falling.',
        markingCriteria: GUIDE,
        reasons: ['Clearer.'],
      },
      node.dotPointText
    );
    expect(save).toEqual({});
    expect(suggestion?.before.question).toBe(prompt.question);
    expect(suggestion?.after).toEqual({
      question: 'Explain how the extract shows demand falling.',
      markingCriteria: GUIDE,
    });
    expect(suggestion?.remaining.join(' ')).toMatch(/no scenario or image/);
  });

  it('keeps a guide written for a new verb with that verb', () => {
    const { save, suggestion } = sortRepair(
      prompt,
      planFix(node),
      { question: 'Assess one cause.', verb: 'ASSESS', markingCriteria: GUIDE, reasons: [] },
      node.dotPointText
    );
    expect(save.markingCriteria).toBeUndefined();
    expect(suggestion?.after.markingCriteria).toBe(GUIDE);
  });
});

describe('applyText — what hangs off the wording follows it', () => {
  it('drops a score given to the old wording', () => {
    const prompt = { ...sound, qualityScore: 40, qualityNotes: 'Weak.' };
    applyText(prompt, 'HSC Economics', { question: 'Explain one cause of a recession.' });
    expect(prompt.question).toBe('Explain one cause of a recession.');
    expect(prompt).not.toHaveProperty('qualityScore');
    expect(prompt).not.toHaveProperty('qualityNotes');
  });

  it('works out the bands of the sample answers again when the verb changes', () => {
    const prompt: Prompt = {
      ...sound,
      verb: 'IDENTIFY',
      sampleAnswers: [{ ...sound.sampleAnswers![0], band: 1 }],
    };
    applyText(prompt, 'HSC Economics', { verb: 'EXPLAIN' });
    expect(prompt.sampleAnswers![0].band).toBeGreaterThan(1);
  });
});

describe('suggestions kept on the device', () => {
  const suggestion: Suggestion = {
    promptId: 'q1',
    before: textOf(sound),
    after: { question: 'Explain one cause.' },
    reasons: [],
    remaining: [],
  };

  it('survive a reload', () => {
    writeSuggestions([suggestion]);
    expect(readSuggestions()).toEqual([suggestion]);
    writeSuggestions([]);
    expect(readSuggestions()).toEqual([]);
  });

  it('are ignored when what is stored is not a list of them', () => {
    window.localStorage.setItem('hsc.contentAudit.suggestions.v1', '{"a":1}');
    expect(readSuggestions()).toEqual([]);
    window.localStorage.setItem('hsc.contentAudit.suggestions.v1', 'not json');
    expect(readSuggestions()).toEqual([]);
  });

  it('lapse once the words they would replace have changed', () => {
    expect(isCurrent(suggestion, sound)).toBe(true);
    expect(isCurrent(suggestion, { ...sound, question: 'Edited since.' })).toBe(false);
    // The guide is not part of this change, so editing it does not matter.
    expect(isCurrent(suggestion, { ...sound, markingCriteria: 'x' })).toBe(true);
  });
});
