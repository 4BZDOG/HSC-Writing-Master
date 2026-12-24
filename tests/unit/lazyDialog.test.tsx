import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { lazyDialog } from '../../components/lazyDialog';

/**
 * `lazyDialog` keeps a modal out of the first download until it is opened, and
 * then keeps it mounted, so a dialog that holds its own state behaves exactly as
 * the directly imported one did.
 */

interface ProbeProps {
  isOpen: boolean;
  label: string;
}

const mounts = vi.fn();

const Probe = ({ isOpen, label }: ProbeProps) => {
  useEffect(() => {
    mounts();
  }, []);
  return isOpen ? <div role="dialog">{label}</div> : null;
};

describe('lazyDialog', () => {
  beforeEach(() => {
    mounts.mockClear();
  });

  it('does not load the dialog while it is closed', () => {
    const load = vi.fn(() => Promise.resolve({ default: Probe }));
    const Dialog = lazyDialog<ProbeProps>(load);

    const { container } = render(<Dialog isOpen={false} label="Closed" />);

    expect(container.innerHTML).toBe('');
    expect(load).not.toHaveBeenCalled();
    expect(mounts).not.toHaveBeenCalled();
  });

  it('loads the dialog the first time it opens', async () => {
    const load = vi.fn(() => Promise.resolve({ default: Probe }));
    const Dialog = lazyDialog<ProbeProps>(load);

    const { rerender } = render(<Dialog isOpen={false} label="Guide" />);
    rerender(<Dialog isOpen label="Guide" />);

    expect((await screen.findByRole('dialog')).textContent).toBe('Guide');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog mounted after it closes, so its state survives a reopen', async () => {
    const Dialog = lazyDialog<ProbeProps>(() => Promise.resolve({ default: Probe }));

    const { rerender } = render(<Dialog isOpen label="Brief" />);
    await screen.findByRole('dialog');
    rerender(<Dialog isOpen={false} label="Brief" />);

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(mounts).toHaveBeenCalledTimes(1));

    rerender(<Dialog isOpen label="Brief" />);
    expect((await screen.findByRole('dialog')).textContent).toBe('Brief');
    expect(mounts).toHaveBeenCalledTimes(1);
  });
});
