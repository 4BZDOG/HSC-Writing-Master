import { describe, it, expect, beforeEach } from 'vitest';
import {
  compareAttempts,
  criterionKey,
  matchCriteria,
  nextMarkGuidance,
  aiWordingShare,
  judgeAssistance,
  markDraftAdoptedAi,
  takeDraftAdoptedAi,
  resetAdoptedAi,
} from '../../utils/attemptProgress';
import type { EvaluationCriterion } from '../../types';

const crit = (
  criterion: string,
  mark: number,
  maxMark: number,
  feedback = ''
): EvaluationCriterion => ({ criterion, mark, maxMark, feedback }) as EvaluationCriterion;

describe('criterionKey', () => {
  it('ignores case, punctuation and a leading number', () => {
    expect(criterionKey('1. Explains CAUSE and effect!')).toBe('explains cause and effect');
    expect(criterionKey('Criterion 2) Uses terms')).toBe('uses terms');
  });
});

describe('matchCriteria', () => {
  it('pairs by name, then by close wording, then by position', () => {
    const prev = [crit('Explains cause and effect', 1, 3), crit('Uses relevant terms', 1, 2)];
    const curr = [crit('Uses relevant terminology', 2, 2), crit('explains cause and effect', 3, 3)];
    const m = matchCriteria(prev, curr);
    expect(m[0]?.criterion).toBe('Uses relevant terms');
    expect(m[1]?.criterion).toBe('Explains cause and effect');
  });

  it('leaves a criterion unmatched when nothing fits', () => {
    const m = matchCriteria(
      [crit('Explains cause', 1, 3)],
      [crit('Gives an example', 1, 2), crit('Other', 1, 1)]
    );
    expect(m.filter(Boolean)).toHaveLength(0);
  });
});

describe('compareAttempts', () => {
  it('shows a 3/6 to 5/6 move and which criteria earned the marks', () => {
    const prev = {
      overallMark: 3,
      overallBand: 3,
      criteria: [
        crit('Explains cause and effect', 1, 3),
        crit('Uses relevant terms', 2, 2),
        crit('Gives an example', 0, 1),
      ],
    };
    const curr = {
      overallMark: 5,
      overallBand: 5,
      criteria: [
        crit('Explains cause and effect', 2, 3),
        crit('Uses relevant terms', 2, 2),
        crit('Gives an example', 1, 1),
      ],
    };
    const c = compareAttempts(prev, curr, 6);
    expect(c.markDelta).toBe(2);
    expect(c.bandDelta).toBe(2);
    expect(c.criteria.map((x) => x.movement)).toEqual(['improved', 'held', 'met']);
    expect(c.newlyMetCount).toBe(1);
    expect(c.gains.map((g) => g.criterion)).toEqual([
      'Explains cause and effect',
      'Gives an example',
    ]);
    expect(c.losses).toHaveLength(0);
  });

  it('reports a criterion that lost marks', () => {
    const c = compareAttempts(
      { overallMark: 2, overallBand: 2, criteria: [crit('A thing', 2, 2)] },
      { overallMark: 1, overallBand: 1, criteria: [crit('A thing', 1, 2)] },
      2
    );
    expect(c.losses.map((l) => l.criterion)).toEqual(['A thing']);
    expect(c.criteria[0].movement).toBe('dropped');
  });
});

describe('nextMarkGuidance', () => {
  it('targets one mark up and lists criteria with marks left, biggest gap first', () => {
    const g = nextMarkGuidance(
      {
        overallMark: 3,
        criteria: [
          crit('Full', 2, 2),
          crit('Small gap', 1, 2, 'add a link'),
          crit('Big gap', 0, 3, 'explain why'),
        ],
        improvements: ['Link to the question', ' '],
        quickTip: '  Explain the cause. ',
      },
      6
    );
    expect(g.targetMark).toBe(4);
    expect(g.focus.map((f) => f.criterion)).toEqual(['Big gap', 'Small gap']);
    expect(g.improvements).toEqual(['Link to the question']);
    expect(g.quickTip).toBe('Explain the cause.');
  });

  it('never aims past the total', () => {
    expect(nextMarkGuidance({ overallMark: 6, criteria: [], improvements: [] }, 6).targetMark).toBe(
      6
    );
  });
});

describe('assistance', () => {
  const ai =
    'The industrial revolution caused rapid urban growth because factories drew workers from rural areas into crowded cities where housing was scarce.';
  const own =
    'Factories needed workers so people moved to the cities and the cities got very crowded.';

  beforeEach(() => resetAdoptedAi());

  it('reads an answer in the student’s own words as independent', () => {
    expect(aiWordingShare(own, [ai], [])).toBe(0);
    expect(judgeAssistance(own, [ai], [], false).assisted).toBe(false);
  });

  it('reads a copied rewrite as AI-assisted', () => {
    const v = judgeAssistance(ai, [ai], [own], false);
    expect(v.assisted).toBe(true);
    expect(v.aiShare).toBeGreaterThan(0.9);
  });

  it('does not count wording the student wrote first and the AI kept', () => {
    const rewriteKeepingTheirs = `${own} This shows how industry reshaped where people lived.`;
    expect(judgeAssistance(own, [rewriteKeepingTheirs], [own], false).assisted).toBe(false);
  });

  it('a resubmitted unchanged answer stays independent', () => {
    expect(judgeAssistance(own, [ai], [own], false).assisted).toBe(false);
  });

  it('lowers the bar once the draft took a rewrite', () => {
    const mostlyOwn =
      'Before the mills opened most families farmed small plots and sold what little they grew at local markets each week. ' +
      'When steam power arrived owners built large works near coal and rivers, and wages there beat anything a labourer could earn in a field. ' +
      'Over two generations whole villages emptied as young people left for steady pay. ' +
      'Factories drew workers from rural areas into crowded cities.';
    const share = aiWordingShare(mostlyOwn, [ai], []);
    expect(share).toBeGreaterThan(0.05);
    expect(share).toBeLessThan(0.15);
    expect(judgeAssistance(mostlyOwn, [ai], [], false).assisted).toBe(false);
    expect(judgeAssistance(mostlyOwn, [ai], [], true).assisted).toBe(true);
  });

  it('remembers an adopted rewrite once per question', () => {
    markDraftAdoptedAi('p1');
    expect(takeDraftAdoptedAi('p2')).toBe(false);
    expect(takeDraftAdoptedAi('p1')).toBe(true);
    expect(takeDraftAdoptedAi('p1')).toBe(false);
  });
});
