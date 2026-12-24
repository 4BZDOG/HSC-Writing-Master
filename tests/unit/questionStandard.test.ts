import { describe, it, expect } from 'vitest';
import {
  buildQuestionStandard,
  higherSecondTask,
  lowerShoutedVerbs,
  questionProblems,
  verbForRepair,
} from '../../utils/questionStandard';
import type { Prompt } from '../../types';
import { allQuestions } from './support/shippedCourseData';

const prompt = (question: string, over: Partial<Prompt> = {}): Prompt =>
  ({ id: 'p', question, verb: 'EXPLAIN', totalMarks: 4, ...over }) as Prompt;

const ids = (question: string, over: Partial<Prompt> = {}, dotPoint = '') =>
  questionProblems(prompt(question, over), dotPoint).map((p) => p.id);

describe('the question standard, as rules for a prompt', () => {
  it('rules out calculation in a science answered in words, and only there', () => {
    expect(buildQuestionStandard('HSC Biology')).toContain('no calculation');
    expect(buildQuestionStandard('HSC Investigating Science')).toContain('no calculation');
    for (const course of [
      'HSC Economics',
      'HSC Enterprise Computing',
      'HSC Health and Movement Science',
    ])
      expect(buildQuestionStandard(course)).not.toContain('no calculation');
  });
});

describe('what a rule can see is wrong with a question', () => {
  it('finds nothing wrong with a plain question', () => {
    expect(ids('Explain how a feedback loop keeps body temperature stable.')).toEqual([]);
  });

  it.each([
    ['shoutedVerb', 'Using the schedule, ANALYSE why the cost rises.', {}],
    [
      'secondTask',
      'Define hyperinflation and explain how it challenged the Republic.',
      { verb: 'DEFINE' },
    ],
    ['longQuestion', `Explain ${'why this matters to the whole system '.repeat(8)}.`, {}],
    ['missingStimulus', 'Explain how the extract presents memory.', {}],
    ['spelling', 'Explain how an organization analyzes risk.', {}],
    ['marksInQuestion', 'Explain two causes of the recession (4 marks).', {}],
  ])('%s', (id, question, over) => {
    expect(ids(question, over as Partial<Prompt>)).toContain(id);
  });

  it('finds a dot point handed back as a question, and not one built on it', () => {
    const dotPoint = 'factors affecting labour force participation in Australia';
    expect(
      ids('Describe the factors affecting labour force participation in Australia.', {}, dotPoint)
    ).toContain('restatesDotPoint');
    expect(
      ids(
        'Explain why the participation rate of older workers rose while wages stood still.',
        {},
        dotPoint
      )
    ).toEqual([]);
  });

  it('accepts a source that is printed', () => {
    const question = 'Explain how the extract presents memory.';
    expect(ids(question, { scenario: 'An extract about a house by the sea.' })).toEqual([]);
    expect(
      ids(question, { scenarioImage: { src: 'x' } as unknown as Prompt['scenarioImage'] })
    ).toEqual([]);
  });

  it('reads past code, where a capital word or an American spelling is not prose', () => {
    expect(ids('Explain what `SELECT color FROM STATE` returns.')).toEqual([]);
  });

  it('says nothing about a past HSC question, whose wording is NESA’s', () => {
    expect(
      ids('ANALYSE the organization in the extract (4 marks).', {
        isPastHSC: true,
        verb: 'ANALYSE',
      })
    ).toEqual([]);
  });
});

describe('a second task that asks for more than the verb', () => {
  it('names the more demanding verb', () => {
    expect(higherSecondTask('Outline the process, and evaluate its impact.', 'OUTLINE')).toBe(
      'EVALUATE'
    );
  });

  it('allows a second instruction that supports the first', () => {
    expect(
      higherSecondTask('Evaluate the policy, and explain one alternative.', 'EVALUATE')
    ).toBeNull();
  });

  it('is not misled by a verb used as an ordinary word', () => {
    expect(
      higherSecondTask('Describe how historians select and interpret evidence.', 'DESCRIBE')
    ).toBeNull();
  });

  it('reads a tag in any case', () => {
    expect(
      higherSecondTask(
        'Explain the cause, and explain why it matters.',
        'Explain' as Prompt['verb']
      )
    ).toBeNull();
  });

  it('is the verb a repair is written for', () => {
    const question = 'Define hyperinflation and explain how it challenged the Republic.';
    expect(verbForRepair({ question, verb: 'DEFINE' })).toBe('EXPLAIN');
    expect(verbForRepair({ question: 'Define hyperinflation.', verb: 'DEFINE' })).toBe('DEFINE');
  });
});

describe('putting a capital verb into sentence case', () => {
  it.each([
    ['DESCRIBE the process.', 'Describe the process.'],
    ['Using the schedule, ANALYSE why it rises.', 'Using the schedule, analyse why it rises.'],
    ['Read the case. JUSTIFY one change.', 'Read the case. Justify one change.'],
    [
      'Explain what `SELECT state` does and why the ACCC acts.',
      'Explain what `SELECT state` does and why the ACCC acts.',
    ],
  ])('%s', (from, to) => {
    expect(lowerShoutedVerbs(from)).toBe(to);
  });
});

describe('the shipped questions', () => {
  it('have no command verb in capitals', () => {
    const shouted = allQuestions()
      .filter((q) => questionProblems(q.prompt as Prompt).some((p) => p.id === 'shoutedVerb'))
      .map((q) => q.prompt.id);
    expect(shouted).toEqual([]);
  });
});

describe('the standard against NESA’s own questions', () => {
  // The rules are drawn from these questions, so one that NESA breaks often is the wrong rule.
  it('would find little wrong with them if they were not protected', () => {
    const nesa = allQuestions().filter((q) => q.prompt.isPastHSC);
    expect(nesa.length).toBeGreaterThan(2000);
    const broken = (id: string) =>
      nesa.filter(({ prompt: p, dotPointText }) =>
        questionProblems({ ...(p as Prompt), isPastHSC: false }, dotPointText).some(
          (x) => x.id === id
        )
      ).length / nesa.length;
    expect(broken('shoutedVerb')).toBeLessThan(0.005);
    expect(broken('restatesDotPoint')).toBeLessThan(0.02);
    expect(broken('longQuestion')).toBeLessThan(0.02);
    expect(broken('marksInQuestion')).toBeLessThan(0.005);
  });
});
