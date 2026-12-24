import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, cleanup, act } from '@testing-library/react';
import EvaluationProgressBar from '../../components/EvaluationProgressBar';
import LoadingIndicator from '../../components/LoadingIndicator';
import AiWaitLine from '../../components/AiWaitLine';
import { progressOf } from '../../services/aiCore';
import { recordWait } from '../../utils/aiTimings';
import { WITHHELD_FEEDBACK } from '../../utils/withheldFeedback';
import type { EvaluationResult } from '../../types';

/** What a person is told while the AI works: what it reports, and nothing it does not. */

const marking = {
  overallMark: 5,
  overallBand: 4,
  quickTip: 'Say why it matters.',
} as EvaluationResult;
const status = (): string => screen.getByRole('status').textContent ?? '';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the marking wait', () => {
  it('follows the marker through its stages', () => {
    const report = progressOf('marking').begin({ withRewrite: true });
    render(<EvaluationProgressBar totalMarks={8} />);
    // The card is drawn after the wait began, and still knows there is an improved answer to come.
    expect(screen.getByText('1 of 4')).toBeTruthy();

    act(() => report({ phase: 'thinking', message: '' }));
    expect(status()).toMatch(/marker is reading your response/i);

    act(() => report({ phase: 'writing', message: '', criteria: 1 }));
    expect(status()).toMatch(/writing your feedback/i);
    expect(screen.getByText('1 criterion marked so far')).toBeTruthy();

    act(() => report({ phase: 'rewriting', message: '', marking }));
    act(() => report({ phase: 'rewriting', message: '', words: 45 }));
    expect(screen.getByText('4 of 4')).toBeTruthy();
    // The mark, the band and the tip are final, so they are shown now, and read out once.
    expect(status()).toMatch(/you got 5 out of 8.*writing your improved answer/i);
    expect(screen.getByText('Band 4')).toBeTruthy();
    expect(screen.getByText('Say why it matters.')).toBeTruthy();
    // The count is on the card but not in what a screen reader is told on every change.
    expect(screen.getByText('45 words so far')).toBeTruthy();
    expect(status()).not.toMatch(/45/);
  });

  it('has no segment for an improved answer the plan does not include', () => {
    progressOf('marking').begin({ withRewrite: false });
    render(<EvaluationProgressBar />);
    expect(screen.getByText('1 of 3')).toBeTruthy();
  });

  it('never shows the withheld line as a tip', () => {
    const report = progressOf('marking').begin({ withRewrite: true });
    render(<EvaluationProgressBar totalMarks={8} />);
    act(() =>
      report({
        phase: 'rewriting',
        message: '',
        marking: { ...marking, quickTip: WITHHELD_FEEDBACK },
      })
    );
    expect(screen.queryByText(WITHHELD_FEEDBACK)).toBeNull();
    expect(screen.queryByText(/coach.s tip/i)).toBeNull();
  });

  it('keeps counting for a student who leaves the question and comes back', () => {
    progressOf('marking').begin();
    const { unmount } = render(<EvaluationProgressBar />);
    act(() => void vi.advanceTimersByTime(20_000));
    unmount();
    act(() => void vi.advanceTimersByTime(5_000));
    render(<EvaluationProgressBar />);
    expect(screen.getByText('0:25')).toBeTruthy();
  });

  it('gives a usual time only from this device’s own markings', () => {
    progressOf('marking').begin();
    const { unmount } = render(<EvaluationProgressBar />);
    expect(screen.queryByText(/usually/i)).toBeNull();
    act(() => void vi.advanceTimersByTime(61_000));
    expect(screen.getByText(/still working/i)).toBeTruthy();
    unmount();

    for (const seconds of [28, 34, 70]) recordWait('marking', seconds * 1000);
    progressOf('marking').begin();
    render(<EvaluationProgressBar />);
    expect(screen.getByText('Usually about 35s')).toBeTruthy();
  });
});

describe('any other AI wait', () => {
  const steps = ['Choosing a setting', 'Writing the scenario'];

  it('moves on when the model starts writing, not when the clock says so', () => {
    const report = progressOf('scenario').begin();
    render(<LoadingIndicator wait="scenario" task="generation" messages={steps} />);
    act(() => void vi.advanceTimersByTime(30_000));
    expect(status()).toMatch(/choosing a setting/i);
    act(() => report({ phase: 'writing', message: '', words: 24 }));
    expect(status()).toMatch(/writing the scenario/i);
    expect(screen.getByText('24 words so far')).toBeTruthy();
  });

  it('says when it is trying again', () => {
    const report = progressOf('scenario').begin();
    render(<LoadingIndicator wait="scenario" task="generation" messages={steps} />);
    act(() => report({ phase: 'retrying', message: 'The marker is busy. Trying again (1 of 3).' }));
    expect(status()).toMatch(/trying again \(1 of 3\)/i);
  });

  it('does not open on the end of the last one', () => {
    const report = progressOf('handwriting').begin();
    report({ phase: 'writing', message: '', words: 200 });
    report({ phase: 'done', message: '' });
    act(() => void vi.advanceTimersByTime(90_000));
    // On screen while the pages are prepared, before the call begins.
    render(
      <LoadingIndicator wait="handwriting" task="enrichment" messages={['Reading', 'Copying']} />
    );
    expect(status()).toMatch(/reading/i);
    expect(screen.getByText('0:00')).toBeTruthy();
    expect(screen.queryByText(/200 words/)).toBeNull();
  });

  it('has a one-line form for a small space', () => {
    const report = progressOf('briefing').begin();
    render(
      <AiWaitLine wait="briefing" steps={['Reading this outcome', 'Writing your briefing']} />
    );
    expect(status()).toBe('Reading this outcome');
    act(() => report({ phase: 'writing', message: '', words: 60 }));
    expect(status()).toBe('Writing your briefing');
    expect(screen.getByText('60 words so far').getAttribute('aria-hidden')).toBe('true');
  });
});
