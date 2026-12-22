import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import DraftSyncPanel, { type DraftSyncPanelProps } from '../../components/DraftSyncPanel';

const handlers = () => ({
  onKeepThisVersion: vi.fn(),
  onUseOtherVersion: vi.fn(),
  onUseCopy: vi.fn(),
  onDeleteCopy: vi.fn(),
  onDismissError: vi.fn(),
});

const base = (over: Partial<DraftSyncPanelProps> = {}): DraftSyncPanelProps => ({
  status: 'idle',
  localWords: 3,
  copies: [],
  error: null,
  ...handlers(),
  ...over,
});

describe('DraftSyncPanel', () => {
  it('renders nothing when there is no conflict, copy, error or offline state', () => {
    const { container } = render(<DraftSyncPanel {...base()} />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('section')).toBeNull();
  });

  it('offers both versions and keeps the one not chosen as a copy', () => {
    const props = base({
      conflict: {
        rev: 3,
        text: 'Written on the phone',
        elapsed: 0,
        updatedAt: '2026-12-22T06:00:00Z',
      },
    });
    render(<DraftSyncPanel {...props} />);

    expect(screen.getByText(/also changed on another device/)).toBeTruthy();
    expect(screen.getByText(/Both versions are kept/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: "Keep this device's version" }));
    expect(props.onKeepThisVersion).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: "Use the other device's version" }));
    expect(props.onUseOtherVersion).toHaveBeenCalledTimes(1);
  });

  it('shows the other version only when asked', () => {
    render(
      <DraftSyncPanel
        {...base({
          conflict: {
            rev: 3,
            text: 'The phone text',
            elapsed: 0,
            updatedAt: '2026-12-22T06:00:00Z',
          },
        })}
      />
    );
    expect(screen.queryByText('The phone text')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read the other version' }));
    expect(screen.getByText('The phone text')).toBeTruthy();
  });

  it('lists kept copies with their own actions', () => {
    const props = base({
      copies: [
        {
          id: 'copy-1',
          promptId: 'q1',
          text: 'Set aside words',
          elapsed: 0,
          keptAt: '2026-12-22T06:00:00Z',
        },
      ],
    });
    render(<DraftSyncPanel {...props} />);

    expect(screen.getByText('Kept copies (1)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use this copy' }));
    expect(props.onUseCopy).toHaveBeenCalledWith('copy-1');
    fireEvent.click(screen.getByRole('button', { name: 'Delete this kept copy' }));
    expect(props.onDeleteCopy).toHaveBeenCalledWith('copy-1');
  });

  it('says when the device is offline, and keeps the words here', () => {
    render(<DraftSyncPanel {...base({ status: 'offline' })} />);
    expect(screen.getByRole('status').textContent).toMatch(/offline/);
  });

  it('shows an action error and lets the student dismiss it', () => {
    const props = base({ error: 'The other device changed this again.' });
    render(<DraftSyncPanel {...props} />);
    expect(screen.getByRole('alert').textContent).toContain('The other device changed this again.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss this message' }));
    expect(props.onDismissError).toHaveBeenCalledTimes(1);
  });
});
