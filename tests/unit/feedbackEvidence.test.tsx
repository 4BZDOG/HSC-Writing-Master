import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import type { EvaluationResult, Prompt, PromptVerb } from '../../types';
import { redactPaidFeedback } from '../../api/_lib/entitlements';
import { EvaluationResponseSchema } from '../../services/aiSchemas';
import { markConsistency } from '../../components/feedback/MarkBreakdown';
import { criteriaToWorkOn } from '../../components/feedback/NextMarkCard';
import { reportLevels } from '../../utils/reportLevels';

/**
 * The marking report, redesigned around the next mark: what would earn it comes
 * first, each criterion is tied to the passages of the response its mark rests
 * on, a criterion with nothing behind it says so, and the figures are shown to
 * add up to the mark the guide gives.
 */
const lock = vi.hoisted(() => ({ feedback: false }));

vi.mock('../../services/entitlements', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/entitlements')>()),
  isFeatureLocked: () => false,
  isFeedbackLocked: () => lock.feedback,
  requestUpgrade: vi.fn(),
}));
vi.mock('../../pdf', () => ({ exportEvaluationPdf: vi.fn() }));

import EvaluationDisplay from '../../components/EvaluationDisplay';

afterEach(() => {
  cleanup();
  lock.feedback = false;
});

const prompt = {
  id: 'p1',
  question: 'Explain the purposes of data visualisation.',
  totalMarks: 6,
  verb: 'EXPLAIN' as PromptVerb,
  keywords: [],
  sampleAnswers: [],
} as unknown as Prompt;

const answer =
  'Data visualisation helps people find patterns quickly.\n\n' +
  'A line graph of monthly sales shows a seasonal trend that a table hides.';

const result = (): EvaluationResult =>
  ({
    overallMark: 3,
    overallBand: reportLevels(prompt, 3).you.band,
    overallFeedback: 'Sound start.',
    quickTip: 'Explain why each purpose matters.',
    strengths: [],
    improvements: [],
    criteria: [
      {
        criterion: 'Identifies purposes',
        mark: 2,
        maxMark: 2,
        feedback: 'Two purposes named.',
        evidence: ['helps people find patterns quickly'],
        missing: '',
        nextStep: '',
      },
      {
        criterion: 'Explains with an example',
        mark: 1,
        maxMark: 2,
        feedback: 'The example is described, not explained.',
        evidence: ['A line graph of monthly sales shows a seasonal trend'],
        missing: 'Why the trend matters to a decision.',
        nextStep: 'Say what a manager would do differently because of the trend.',
      },
      {
        criterion: 'Links to the audience',
        mark: 0,
        maxMark: 2,
        feedback: 'No audience is considered.',
        evidence: [],
        missing: 'Any reference to who reads the chart.',
        nextStep: 'Name the audience and what they need from the chart.',
      },
    ],
  }) as unknown as EvaluationResult;

const renderReport = (r = result()) =>
  render(
    <EvaluationDisplay
      result={r}
      prompt={prompt}
      userAnswer={answer}
      onImproveAnswer={vi.fn()}
      isImproving={false}
      improveAnswerError={null}
    />
  );

describe('What earns the next level', () => {
  it('lists the criteria with marks to earn, biggest gap first, with what is missing', () => {
    renderReport();
    // The fixture's next level is a band up, so the card leads with the band it reaches.
    const card = screen.getByRole('region', { name: /What earns Band \d/ });
    const items = within(card).getAllByRole('listitem');
    expect(items[0].textContent).toContain('Links to the audience');
    expect(items[1].textContent).toContain('Explains with an example');
    expect(within(card).queryByText('Identifies purposes')).toBeNull();
    expect(items[0].textContent).toContain('Nothing in your response addresses this yet');
    expect(items[1].textContent).toContain('Why the trend matters to a decision.');
    expect(items[1].textContent).toContain(
      'Say what a manager would do differently because of the trend.'
    );
  });

  it('withholds what is missing where the plan withholds feedback', () => {
    lock.feedback = true;
    renderReport();
    expect(screen.queryByText(/Why the trend matters/)).toBeNull();
    expect(screen.queryByText(/Nothing in your response addresses this yet/)).toBeNull();
  });
});

describe('the response, annotated', () => {
  it('marks each criterion’s evidence and links the two both ways', () => {
    renderReport();
    const response = screen
      .getByRole('complementary', { name: /Criteria and their evidence/ })
      .closest('section') as HTMLElement;
    const marks = response.querySelectorAll('mark');
    expect(marks).toHaveLength(2);
    expect(marks[1].getAttribute('data-criteria')).toBe('1');

    // Choosing the passage chooses its criterion and says what it still needs.
    fireEvent.click(marks[1]);
    const criterion = within(response).getByRole('button', { name: /Explains with an example/ });
    expect(criterion.getAttribute('aria-pressed')).toBe('true');
    expect(within(response).getByText('Why the trend matters to a decision.')).toBeTruthy();

    // A criterion with nothing behind it says so.
    expect(
      within(response).getByRole('button', { name: /Links to the audience/ }).textContent
    ).toContain('No evidence found');
  });

  it('“Show where in your response” picks out the criterion’s passage', () => {
    renderReport();
    fireEvent.click(screen.getByRole('button', { name: 'Show where in your response' }));
    const pressed = screen
      .getAllByRole('button', { pressed: true })
      .map((b) => b.textContent ?? '');
    expect(pressed.some((t) => t.includes('Explains with an example'))).toBe(true);
  });

  it('shows the plain response where there is no evidence to mark', () => {
    const r = result();
    r.criteria.forEach((c) => delete (c as { evidence?: string[] }).evidence);
    renderReport(r);
    expect(document.querySelectorAll('mark[data-criteria]')).toHaveLength(0);
    expect(screen.getByText(/as submitted/)).toBeTruthy();
  });
});

describe('the report’s figures and links', () => {
  it('shows how the criteria add up to the mark and the band', () => {
    renderReport();
    const card = screen.getByRole('region', { name: 'How your mark adds up' });
    expect(card.textContent).toContain('3/6');
    expect(card.textContent).toMatch(/Band \d/);
    expect(card.textContent).not.toContain('do not line up');
  });

  it('links to each section the report has', () => {
    renderReport();
    const nav = screen.getByRole('navigation', { name: 'Report sections' });
    const labels = within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(labels).toEqual([
      'Next mark',
      'Improved response',
      'Commentary',
      'Criteria',
      'Your response',
    ]);
    for (const a of within(nav).getAllByRole('link')) {
      const id = a.getAttribute('href')!.slice(1);
      expect(document.getElementById(id)).not.toBeNull();
    }
  });
});

describe('markConsistency', () => {
  const levels = reportLevels(prompt, 3);
  it('accepts criteria that sum to the mark', () => {
    const c = markConsistency(result(), 6, levels);
    expect(c.additive).toBe(true);
    expect(c.sumsToMark).toBe(true);
    expect(c.bandMatchesGuide).toBe(true);
  });
  it('flags a stored band the guide would not give', () => {
    const c = markConsistency({ ...result(), overallBand: levels.you.band + 1 }, 6, levels);
    expect(c.bandMatchesGuide).toBe(false);
  });
});

describe('criteriaToWorkOn', () => {
  it('orders by the marks left, then by the marker’s order', () => {
    expect(criteriaToWorkOn(result().criteria).map((c) => c.index)).toEqual([2, 1]);
  });
});

describe('the data behind it', () => {
  it('accepts results with and without the new criterion fields', () => {
    const parsed = EvaluationResponseSchema.parse(result());
    expect(parsed.criteria[1].evidence).toEqual([
      'A line graph of monthly sales shows a seasonal trend',
    ]);
    const old = EvaluationResponseSchema.parse({
      overallMark: 1,
      overallBand: 1,
      criteria: [{ criterion: 'A', mark: 1, maxMark: 2, feedback: 'x' }],
    });
    expect(old.criteria[0].evidence).toBeUndefined();
  });

  it('withholds the evidence, gaps and next steps from the free plan', () => {
    const redacted = redactPaidFeedback(result() as unknown as Record<string, unknown>, {
      feedbackDetail: true,
      rewrite: false,
    });
    const criteria = redacted.criteria as Array<Record<string, unknown>>;
    expect(criteria.every((c) => (c.evidence as string[]).length === 0)).toBe(true);
    expect(criteria.every((c) => c.missing === '' && c.nextStep === '')).toBe(true);
  });
});
