import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import GuestDraftNotice from '../../components/GuestDraftNotice';

const draft = { promptId: 'q1', text: 'Rivers carry silt.', at: Date.now() };

const open = async (hasResponse = false) => {
  const handlers = { onUse: vi.fn(), onLeaveOut: vi.fn() };
  render(<GuestDraftNotice draft={draft} hasResponse={hasResponse} {...handlers} />);
  fireEvent.click(screen.getByRole('button', { name: 'See the words' }));
  const dialog = await screen.findByRole('dialog', { name: 'Is this your writing?' });
  return { dialog, ...handlers };
};

describe('GuestDraftNotice', () => {
  it('says there are words waiting without showing them or using them', () => {
    const onUse = vi.fn();
    render(
      <GuestDraftNotice draft={draft} hasResponse={false} onUse={onUse} onLeaveOut={vi.fn()} />
    );
    expect(screen.getByText(/3 words written as a guest/)).toBeTruthy();
    expect(screen.queryByText(draft.text)).toBeNull();
    expect(onUse).not.toHaveBeenCalled();
  });

  it('shows the words in full, and uses them only when asked', async () => {
    const { dialog, onUse, onLeaveOut } = await open();
    expect(dialog.textContent).toContain(draft.text);
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use these words' }));
    expect(onUse).toHaveBeenCalledTimes(1);
    expect(onLeaveOut).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves them out when they are not wanted', async () => {
    const { onUse, onLeaveOut } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Leave it out' }));
    expect(onLeaveOut).toHaveBeenCalledTimes(1);
    expect(onUse).not.toHaveBeenCalled();
  });

  it('decides nothing when it is closed', async () => {
    const { onUse, onLeaveOut } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onUse).not.toHaveBeenCalled();
    expect(onLeaveOut).not.toHaveBeenCalled();
  });

  it('says they go below a response that already has words', async () => {
    const { dialog } = await open(true);
    expect(dialog.textContent).toContain('go below them');
    expect(screen.getByRole('button', { name: 'Add below my response' })).toBeTruthy();
  });
});
