import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import type { EvaluationResult, Prompt, PromptVerb } from '../../types';
import type { JournalAttempt } from '../../services/attemptJournal';

/**
 * The Try again learning cycle: a retry is offered from the feedback, the
 * guidance it is written against sits beside the editor without the rewrite,
 * and the next result says what moved since the attempt before.
 */
const lock = vi.hoisted(() => ({ feedback: false }));

vi.mock('../../services/entitlements', () => ({
  isFeatureLocked: () => false,
  isFeedbackLocked: () => lock.feedback,
  planLabelForFeature: () => 'Plus',
  lowestPlanForFeature: () => 'plus',
  PLAN_SHORT_LABELS: { free: 'Free', plus: 'Plus', school: 'School' },
  requestUpgrade: vi.fn(),
  describeAccess: () => ({ state: 'open', cta: 'none', ctaLabel: '', explanation: '' }),
}));
vi.mock('../../pdf', () => ({ exportEvaluationPdf: vi.fn() }));

import EvaluationResultModal from '../../components/EvaluationResultModal';
import TryAgainBrief from '../../components/TryAgainBrief';
import AttemptHistoryModal from '../../components/AttemptHistoryModal';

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

const crit = (criterion: string, mark: number, maxMark: number, feedback: string) => ({
  criterion,
  mark,
  maxMark,
  feedback,
});

const result = (
  mark: number,
  criteria = [
    crit('Explains purposes', mark > 3 ? 3 : 1, 3, 'Say why it helps.'),
    crit('Gives an example', mark > 4 ? 2 : 1, 2, 'Name a real chart.'),
    crit('Uses terms', 1, 1, 'Good.'),
  ]
): EvaluationResult =>
  ({
    overallMark: mark,
    overallBand: mark,
    overallFeedback: 'Sound start.',
    quickTip: 'Explain why each purpose matters.',
    strengths: ['Clear opening'],
    improvements: ['Link each purpose to a user need'],
    criteria,
    revisedAnswer: {
      text: '<p>AI rewrite text.</p>',
      mark: mark + 1,
      band: mark + 1,
      keyChanges: [],
    },
  }) as unknown as EvaluationResult;

const journalled = (
  n: number,
  mark: number,
  extra: Partial<JournalAttempt> = {}
): JournalAttempt => ({
  id: `a${n}`,
  owner: 'local',
  promptId: 'p1',
  at: new Date(2026, 11, n).toISOString(),
  attemptNumber: n,
  draft: `My own answer number ${n}.`,
  wordCount: 5,
  totalMarks: 6,
  verb: 'EXPLAIN' as PromptVerb,
  result: result(mark),
  assisted: false,
  aiShare: 0,
  ...extra,
});

const renderModal = (over: Partial<React.ComponentProps<typeof EvaluationResultModal>> = {}) => {
  const handlers = { onClose: vi.fn(), onUseRevisedAnswer: vi.fn(), onTryAgain: vi.fn() };
  render(
    <EvaluationResultModal
      isOpen
      result={result(3)}
      prompt={prompt}
      userAnswer="Data visualisation helps people see patterns."
      onImproveAnswer={vi.fn()}
      onCompareImprovement={vi.fn()}
      isImproving={false}
      improveAnswerError={null}
      onSaveToSamples={vi.fn()}
      onFeedbackSubmit={vi.fn()}
      {...handlers}
      {...over}
    />
  );
  return handlers;
};

describe('Try again in the feedback footer', () => {
  it('leads the footer, and closes the feedback once the retry is set up', () => {
    const { onTryAgain, onClose, onUseRevisedAnswer } = renderModal();

    const tryAgain = screen.getByRole('button', { name: 'Try again' });
    expect(tryAgain.className).toMatch(/next-rgb/);
    // The rewrite is still on offer, but as the second choice.
    expect(screen.getByRole('button', { name: /Use this version/ }).className).not.toMatch(
      /next-rgb/
    );

    fireEvent.click(tryAgain);
    expect(onTryAgain).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onUseRevisedAnswer).not.toHaveBeenCalled();
  });

  it('is not offered at full marks or where no retry handler is passed', () => {
    renderModal({ result: result(6) });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    cleanup();
    renderModal({ onTryAgain: undefined });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: /Use this version/ }).className).toMatch(/next-rgb/);
  });
});

describe('the progress since the last attempt', () => {
  it('shows 3/6 to 5/6 and the criteria that earned the marks', () => {
    const previous = journalled(1, 3);
    const current = journalled(2, 5, { result: result(5) });
    renderModal({
      result: current.result,
      attempts: { promptId: 'p1', current, previous },
      attemptHistory: [previous, current],
    });

    const panel = screen.getByRole('region', { name: /since attempt 1/ });
    expect(within(panel).getByText(/Up 2 marks since attempt 1/)).toBeTruthy();
    expect(within(panel).getByText('Explains purposes')).toBeTruthy();
    expect(within(panel).getByText('Gives an example')).toBeTruthy();
    expect(within(panel).getByText('Independent')).toBeTruthy();
  });

  it('labels an AI-assisted attempt as such', () => {
    const previous = journalled(1, 3);
    const current = journalled(2, 5, { result: result(5), assisted: true, aiShare: 0.6 });
    renderModal({
      result: current.result,
      attempts: { promptId: 'p1', current, previous },
      attemptHistory: [previous, current],
    });
    expect(screen.getAllByText('AI-assisted').length).toBeGreaterThan(0);
  });

  it('ignores attempts journalled for another question', () => {
    const previous = journalled(1, 3);
    const current = journalled(2, 5, { promptId: 'other' });
    renderModal({ attempts: { promptId: 'other', current, previous } });
    expect(screen.queryByText(/Since your last attempt/)).toBeNull();
  });
});

describe('TryAgainBrief', () => {
  const props = () => ({
    prompt,
    attempts: [journalled(1, 3)],
    feedbackLocked: false,
    onEndTryAgain: vi.fn(),
    onOpenHistory: vi.fn(),
    onStartBlank: vi.fn(),
  });

  it('renders nothing until a retry is under way, so the header alone carries the attempt', () => {
    const { container } = render(<TryAgainBrief {...props()} tryAgain={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('folds to the target mark and opens the criteria on request', () => {
    render(<TryAgainBrief {...props()} tryAgain={{ promptId: 'p1', fromAttemptId: 'a1' }} />);
    const toggle = screen.getByRole('button', { name: /What to work on/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Explains purposes')).toBeNull();
    expect(screen.getByRole('heading', { name: /Attempt 2: aim for 4\/6/ })).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Explains purposes')).toBeTruthy();
  });

  it('during a retry shows the target mark and the marker’s guidance, never the rewrite', () => {
    const p = props();
    render(<TryAgainBrief {...p} tryAgain={{ promptId: 'p1', fromAttemptId: 'a1' }} />);
    expect(screen.getByRole('heading', { name: /Attempt 2: aim for 4\/6/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /What to work on/ }));
    expect(screen.getByText('Explains purposes')).toBeTruthy();
    expect(screen.getByText('Say why it helps.')).toBeTruthy();
    expect(screen.getByText('Link each purpose to a user need')).toBeTruthy();
    // The criterion already at full marks is not listed as work to do.
    expect(screen.queryByText('Uses terms')).toBeNull();
    expect(screen.queryByText(/AI rewrite text/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /See previous answer and feedback/ }));
    expect(p.onOpenHistory).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Start from a blank page/ }));
    expect(p.onStartBlank).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Hide the Try again guidance/ }));
    expect(p.onEndTryAgain).toHaveBeenCalled();
  });

  it('withholds the marker’s prose where the plan does', () => {
    render(
      <TryAgainBrief
        {...props()}
        feedbackLocked
        tryAgain={{ promptId: 'p1', fromAttemptId: 'a1' }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /What to work on/ }));
    expect(screen.getByText('Explains purposes')).toBeTruthy();
    expect(screen.queryByText('Say why it helps.')).toBeNull();
    expect(screen.queryByText('Link each purpose to a user need')).toBeNull();
  });
});

describe('AttemptHistoryModal', () => {
  it('keeps each attempt as submitted, newest first, with its feedback', () => {
    const onTryAgainFrom = vi.fn();
    const onClose = vi.fn();
    const attempts = [
      journalled(1, 3),
      journalled(2, 5, { result: result(5), assisted: true, aiShare: 0.4 }),
    ];
    render(
      <AttemptHistoryModal
        isOpen
        onClose={onClose}
        prompt={prompt}
        attempts={attempts}
        feedbackLocked={false}
        onTryAgainFrom={onTryAgainFrom}
      />
    );

    expect(screen.getByText('My own answer number 2.')).toBeTruthy();
    expect(screen.getByText(/\+2 marks on attempt 1/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Attempt 1/ }));
    expect(screen.getByText('My own answer number 1.')).toBeTruthy();
    expect(screen.getByText('Independent')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Try again from this feedback/ }));
    expect(onTryAgainFrom).toHaveBeenCalledWith('a1');
    expect(onClose).toHaveBeenCalled();
  });
});
