import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import StudentSharingSwitch from '../../components/StudentSharingSwitch';
import {
  fetchSharingState,
  setSharingOn,
  type SharingState,
} from '../../services/studentSharingService';

vi.mock('../../services/studentSharingService', () => ({
  fetchSharingState: vi.fn(),
  answerSharingQuestion: vi.fn(async () => true),
  setSharingOn: vi.fn(),
}));

const state = (overrides: Partial<SharingState> = {}): SharingState => ({
  student: true,
  on: false,
  askedAt: '2026-12-31T09:00:00.000Z',
  under15: false,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
});

it('shows nothing until the answers can be read, and nothing when they cannot', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(null);
  const { container } = render(<StudentSharingSwitch />);
  await waitFor(() => expect(fetchSharingState).toHaveBeenCalled());
  expect(container.innerHTML).toBe('');
});

it('shows nothing to anyone who is not a student', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(state({ student: false }));
  const { container } = render(<StudentSharingSwitch />);
  await waitFor(() => expect(fetchSharingState).toHaveBeenCalled());
  expect(container.innerHTML).toBe('');
});

it('asks the question first when the student has not answered it', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(state({ askedAt: null }));
  render(<StudentSharingSwitch />);
  expect(await screen.findByText("Learn from each other's writing")).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Share my answers' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
});

it('hides the question after "Not now", and saves nothing', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(state({ askedAt: null }));
  const { container } = render(<StudentSharingSwitch />);
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  expect(container.innerHTML).toBe('');
  expect(setSharingOn).not.toHaveBeenCalled();
});

it('is off by default, and turning it on saves the change', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(state({ on: false }));
  vi.mocked(setSharingOn).mockResolvedValue(true);
  render(<StudentSharingSwitch />);
  const toggle = await screen.findByRole('switch');
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByText(/Off\. Your answers are not shared/)).toBeTruthy();
  fireEvent.click(toggle);
  await waitFor(() => expect(setSharingOn).toHaveBeenCalledWith(true));
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
});

it('keeps the old state and says so when the change is not saved', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(state({ on: true }));
  vi.mocked(setSharingOn).mockResolvedValue(false);
  render(<StudentSharingSwitch />);
  const toggle = await screen.findByRole('switch');
  fireEvent.click(toggle);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(toggle.getAttribute('aria-checked')).toBe('true');
});

it('keeps sharing off for a student under 15, and the switch cannot be used', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(state({ under15: true }));
  render(<StudentSharingSwitch />);
  const toggle = await screen.findByRole('switch');
  expect((toggle as HTMLButtonElement).disabled).toBe(true);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByText(/aged 15 and over/)).toBeTruthy();
});
