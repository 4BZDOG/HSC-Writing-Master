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
  localText: 'Written on the laptop',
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

  const conflict = {
    rev: 3,
    text: 'Written on the phone',
    elapsed: 0,
    updatedAt: '2026-12-22T06:00:00Z',
  };
  const copy = (id: string, text: string) => ({
    id,
    promptId: 'q1',
    text,
    elapsed: 0,
    keptAt: '2026-12-22T06:00:00Z',
  });

  it('says both versions are kept, and shows them side by side when asked', async () => {
    render(<DraftSyncPanel {...base({ conflict })} />);

    expect(screen.getByText(/also changed on another device/)).toBeTruthy();
    expect(screen.getByText(/Both versions are kept/)).toBeTruthy();
    expect(screen.queryByText('Written on the phone')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Compare versions' }));
    expect(await screen.findByRole('dialog', { name: 'Choose a version' })).toBeTruthy();
    expect(screen.getByText('Written on the laptop')).toBeTruthy();
    expect(screen.getByText('Written on the phone')).toBeTruthy();
  });

  it.each([
    ["Keep this device's version", 'onKeepThisVersion'],
    ["Use the other device's version", 'onUseOtherVersion'],
  ] as const)('%s, then closes', async (name, handler) => {
    const props = base({ conflict });
    render(<DraftSyncPanel {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare versions' }));
    fireEvent.click(await screen.findByRole('button', { name }));
    expect(props[handler]).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // The card has a fixed height, so copies listed on it left nowhere to write.
  it('keeps the copies off the writing card until they are asked for', async () => {
    const props = base({ copies: [copy('copy-1', 'Set aside words'), copy('copy-2', 'More')] });
    render(<DraftSyncPanel {...props} />);

    expect(screen.getByText('2 earlier versions of this response are kept.')).toBeTruthy();
    expect(screen.queryByText('Set aside words')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'See kept copies' }));
    expect(await screen.findByText('Set aside words')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Use this copy' })[0]);
    expect(props.onUseCopy).toHaveBeenCalledWith('copy-1');
  });

  it('asks before it deletes a copy, because nothing brings one back', async () => {
    const props = base({ copies: [copy('copy-1', 'Set aside words')] });
    render(<DraftSyncPanel {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'See kept copies' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Delete this kept copy' }));
    expect(props.onDeleteCopy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(props.onDeleteCopy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete this kept copy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete for good' }));
    expect(props.onDeleteCopy).toHaveBeenCalledWith('copy-1');
  });

  it('closes when a sync settles the versions, and does not reopen by itself', async () => {
    const { rerender } = render(<DraftSyncPanel {...base({ conflict })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare versions' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();

    rerender(<DraftSyncPanel {...base()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<DraftSyncPanel {...base({ conflict })} />);
    expect(screen.queryByRole('dialog')).toBeNull();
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
