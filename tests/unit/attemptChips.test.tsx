import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import AttemptChips, { type AttemptStatus } from '../../components/AttemptChips';

/**
 * The attempt chips in the Written Response header: the latest mark, the way
 * into the feedback history, and the Try again toggle. The header is measured
 * against the question card's, so these are checked here for what they say and
 * do; their geometry is checked in workspace-chrome.spec.ts.
 */

afterEach(cleanup);

const status = (over: Partial<AttemptStatus> = {}): AttemptStatus => ({
  attemptNumber: 1,
  mark: 3,
  totalMarks: 6,
  attemptCount: 1,
  canTryAgain: true,
  tryingAgain: false,
  onOpenHistory: vi.fn(),
  onToggleTryAgain: vi.fn(),
  ...over,
});

describe('AttemptChips', () => {
  it('names the latest attempt and its mark, and opens the feedback', () => {
    const s = status();
    render(<AttemptChips status={s} />);
    const chip = screen.getByRole('button', {
      name: 'Attempt 1 marked 3 out of 6. See feedback',
    });
    expect(chip.textContent).toContain('Attempt 1');
    expect(chip.textContent).toContain('3/6');
    fireEvent.click(chip);
    expect(s.onOpenHistory).toHaveBeenCalled();
  });

  it('offers the whole history once there is more than one attempt', () => {
    render(<AttemptChips status={status({ attemptNumber: 2, attemptCount: 2 })} />);
    expect(
      screen.getByRole('button', { name: /Attempt 2 marked 3 out of 6\. All 2 attempts/ })
    ).toBeTruthy();
  });

  it('toggles the Try again guidance, and shows it as pressed while open', () => {
    const s = status();
    const { rerender } = render(<AttemptChips status={s} />);
    const tryAgain = screen.getByRole('button', { name: 'Try again' });
    expect(tryAgain.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(tryAgain);
    expect(s.onToggleTryAgain).toHaveBeenCalledTimes(1);

    rerender(<AttemptChips status={status({ tryingAgain: true })} />);
    expect(screen.getByRole('button', { name: 'Try again' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
  });

  it('leaves out Try again at full marks, where there is nothing to earn', () => {
    render(<AttemptChips status={status({ mark: 6, canTryAgain: false })} />);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: /Attempt 1 marked 6 out of 6/ })).toBeTruthy();
  });
});
