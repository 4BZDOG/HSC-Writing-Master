import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import GlobalLoadingOverlay from '../../components/GlobalLoadingOverlay';

/**
 * A usage-limit error is the only explanation a student gets for a stalled
 * marking, so it stays on screen until they close it. It used to hide itself
 * after five seconds, which is shorter than it takes to read.
 */

const QUOTA =
  'Usage Limit Reached: The marker has used its allowance for now. Please try again later.';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('GlobalLoadingOverlay error', () => {
  it('stays up after five seconds, and says what happened as an alert', () => {
    vi.useFakeTimers();
    render(<GlobalLoadingOverlay message={null} error={QUOTA} />);

    expect(screen.getByRole('alert').textContent).toContain('Usage Limit Reached');

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole('button', { name: 'Close this message' })).toBeTruthy();
  });

  it('puts focus on the close button when it opens', () => {
    render(<GlobalLoadingOverlay message={null} error={QUOTA} />);
    const close = screen.getByRole('button', { name: 'Close this message' });
    expect(document.activeElement).toBe(close);
  });

  it('closes on the close button, and on Escape', () => {
    const { unmount } = render(<GlobalLoadingOverlay message={null} error={QUOTA} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close this message' }));
    expect(screen.queryByRole('button', { name: 'Close this message' })).toBeNull();
    unmount();

    render(<GlobalLoadingOverlay message={null} error={QUOTA} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Close this message' })).toBeNull();
  });
});
