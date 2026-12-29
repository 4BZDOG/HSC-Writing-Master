import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import StudentSharingSwitch from '../../components/StudentSharingSwitch';
import { fetchSharingOn, setSharingOn } from '../../services/studentSharingService';

vi.mock('../../services/studentSharingService', () => ({
  fetchSharingOn: vi.fn(),
  setSharingOn: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

it('shows nothing until the value can be read, and nothing when it cannot', async () => {
  vi.mocked(fetchSharingOn).mockResolvedValue(null);
  const { container } = render(<StudentSharingSwitch />);
  await waitFor(() => expect(fetchSharingOn).toHaveBeenCalled());
  expect(container.innerHTML).toBe('');
});

it('is on by default, and says so, and turning it off saves the change', async () => {
  vi.mocked(fetchSharingOn).mockResolvedValue(true);
  vi.mocked(setSharingOn).mockResolvedValue(true);
  render(<StudentSharingSwitch />);

  const toggle = await screen.findByRole('switch', {
    name: /Share anonymised copies of my writing/,
  });
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(screen.getByText(/Sharing is on by default/)).toBeTruthy();

  fireEvent.click(toggle);
  await waitFor(() => expect(setSharingOn).toHaveBeenCalledWith(false));
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
});

it('keeps the old state and says so when the change is not saved', async () => {
  vi.mocked(fetchSharingOn).mockResolvedValue(true);
  vi.mocked(setSharingOn).mockResolvedValue(false);
  render(<StudentSharingSwitch />);

  const toggle = await screen.findByRole('switch');
  fireEvent.click(toggle);
  expect((await screen.findByRole('alert')).textContent).toMatch(/not saved/);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
});
