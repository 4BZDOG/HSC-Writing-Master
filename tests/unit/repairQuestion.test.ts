import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { repairQuestion } from '../../services/geminiService';
import type { CourseOutcome, Prompt } from '../../types';

/**
 * One call mends everything that is wrong with a question. These drive the real code path with
 * only the network replaced, and hold it to what the studio relies on: nothing it was not asked
 * for comes back, NESA's wording is never sent to be changed, and a marking guide that does not
 * fit the marks is never handed over.
 */
const reply = (json: unknown) =>
  ({
    ok: true,
    status: 200,
    json: async () => ({
      text: JSON.stringify(json),
      candidates: [{ finishReason: 'STOP' }],
      usageMetadata: { totalTokenCount: 50 },
    }),
  }) as unknown as Response;

const outcomes: CourseOutcome[] = [
  { code: 'EC-12-01', description: 'explains economic growth' },
  { code: 'EC-12-02', description: 'analyses policy' },
];

const GUIDE = [
  '4 marks: Explains two ways hyperinflation harms savers, with a clear cause for each.',
  '3 marks: Explains one way in detail and describes another.',
  '2 marks: Describes one way.',
  '1 mark: Identifies a feature of hyperinflation.',
].join('\n');

const prompt = (over: Partial<Prompt> = {}): Prompt =>
  ({
    id: 'q1',
    question: 'Define hyperinflation and explain how it harmed savers.',
    verb: 'DEFINE',
    totalMarks: 4,
    scenario: '',
    markingCriteria: GUIDE,
    keywords: ['hyperinflation'],
    linkedOutcomes: ['EC-12-01'],
    sampleAnswers: [],
    ...over,
  }) as Prompt;

const where = (over: Partial<Prompt> = {}) => ({
  prompt: prompt(over),
  courseName: 'HSC Economics',
  syllabus: { topicName: 'Inflation', dotPoint: 'effects of inflation on savers' },
});

describe('repairQuestion', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const sent = (call = 0): string => {
    const body = JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string);
    return JSON.stringify(body);
  };
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('mends every part it is asked for in one call, and says why the wording changed', async () => {
    fetchMock.mockResolvedValue(
      reply({
        question: 'Explain how hyperinflation harms people who hold savings.',
        scenario: '',
        reasons: ['It had two tasks.'],
        markingCriteria: GUIDE,
        keywords: ['hyperinflation', 'real value of savings', 'purchasing power'],
        linkedOutcomes: ['EC-12-01', 'NOT-REAL'],
      })
    );
    const repair = await repairQuestion(
      where(),
      ['wording', 'terms', 'outcomes'],
      ['It is two tasks.'],
      outcomes
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(repair.question).toBe('Explain how hyperinflation harms people who hold savings.');
    // The tag named the smaller of the two tasks, which capped the band.
    expect(repair.verb).toBe('EXPLAIN');
    expect(repair.reasons).toEqual(['It had two tasks.']);
    // An outcome the course does not have is dropped.
    expect(repair.linkedOutcomes).toEqual(['EC-12-01']);
    // Unchanged, so there is nothing to approve.
    expect(repair).not.toHaveProperty('scenario');

    const asked = sent();
    expect(asked).toContain('It is two tasks.');
    expect(asked).toContain('THE QUESTION STANDARD');
    expect(asked).toContain('effects of inflation on savers');
  });

  it('asks only for what is wrong', async () => {
    fetchMock.mockResolvedValue(reply({ linkedOutcomes: ['EC-12-02'] }));
    const repair = await repairQuestion(where(), ['outcomes'], [], outcomes);
    expect(repair).toEqual({ reasons: [], linkedOutcomes: ['EC-12-02'] });
    expect(sent()).not.toContain('THE QUESTION STANDARD');
  });

  it('leaves the wording and the terms of a past HSC question alone, whatever it is asked', async () => {
    const past = where({ isPastHSC: true });
    await expect(repairQuestion(past, ['wording', 'terms'], ['x'], outcomes)).resolves.toEqual({
      reasons: [],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks once more, naming the fault, when the new wording still breaks a rule', async () => {
    fetchMock
      .mockResolvedValueOnce(
        reply({
          question: 'Explain how the extract shows the harm to savers.',
          scenario: '',
          reasons: [],
        })
      )
      .mockResolvedValueOnce(
        reply({ question: 'Explain how hyperinflation harms savers.', scenario: '', reasons: [] })
      );
    const repair = await repairQuestion(
      where({ question: 'Explain effects of inflation on savers.', verb: 'EXPLAIN' }),
      ['wording'],
      ['It repeats the dot point.'],
      outcomes
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sent(1)).toContain('YOUR PREVIOUS ANSWER WAS NOT ACCEPTED');
    expect(repair.question).toBe('Explain how hyperinflation harms savers.');
  });

  it('does not let a rewording drift to another command verb unsaid', async () => {
    fetchMock.mockImplementation(async () =>
      reply({ question: 'Assess how hyperinflation harms savers.', scenario: '', reasons: [] })
    );
    await repairQuestion(
      where({ question: 'Explain inflation.', verb: 'EXPLAIN' }),
      ['wording'],
      ['x'],
      outcomes
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sent(1)).toContain('It opens with ASSESS but is tagged EXPLAIN');
  });

  it('refuses a marking guide that does not fit the marks twice running', async () => {
    fetchMock.mockImplementation(async () => reply({ markingCriteria: '2 marks: a\n1 mark: b' }));
    await expect(
      repairQuestion(where({ markingCriteria: '' }), ['guide'], [], outcomes)
    ).rejects.toThrow(/did not follow the 4-mark ladder.*Nothing was saved/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('puts a capital verb it was sent back into sentence case', async () => {
    fetchMock.mockResolvedValue(
      reply({ question: 'EXPLAIN how hyperinflation harms savers.', scenario: '', reasons: [] })
    );
    const repair = await repairQuestion(
      where({ question: 'Explain inflation.', verb: 'EXPLAIN' }),
      ['wording'],
      ['x'],
      outcomes
    );
    expect(repair.question).toBe('Explain how hyperinflation harms savers.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
