import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { StudentSharingAfterMarking } from '../../components/StudentSharingQuestion';
import {
  answerSharingQuestion,
  fetchSharingState,
  type SharingState,
} from '../../services/studentSharingService';

vi.mock('../../services/studentSharingService', () => ({
  fetchSharingState: vi.fn(),
  answerSharingQuestion: vi.fn(),
}));

const state = (askedAt: string | null): SharingState => ({
  student: true,
  on: askedAt !== null,
  askedAt,
  under15: false,
});

/** A marked answer opens its result, then closes it. */
const markAnswer = (rerender: (ui: React.ReactElement) => void) => {
  rerender(<StudentSharingAfterMarking hasResult={true} />);
  rerender(<StudentSharingAfterMarking hasResult={false} />);
};

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

it('asks once after a marked answer, and not again after a yes', async () => {
  vi.mocked(fetchSharingState)
    .mockResolvedValueOnce(state(null))
    .mockResolvedValue(state('2026-12-31T09:00:00.000Z'));
  vi.mocked(answerSharingQuestion).mockResolvedValue(true);
  const { rerender } = render(<StudentSharingAfterMarking hasResult={false} />);

  markAnswer(rerender);
  fireEvent.click(await screen.findByRole('button', { name: 'Share my answers' }));
  fireEvent.click(await screen.findByRole('button', { name: "Yes, I'm 15 or older" }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Share my answers' })).toBeNull()
  );
  expect(answerSharingQuestion).toHaveBeenCalledWith({ share: true, under15: false });

  markAnswer(rerender);
  await waitFor(() => expect(fetchSharingState).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button', { name: 'Share my answers' })).toBeNull();
});

it('holds "Not now" for the rest of the session', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(state(null));
  const { rerender } = render(<StudentSharingAfterMarking hasResult={false} />);

  markAnswer(rerender);
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  expect(answerSharingQuestion).not.toHaveBeenCalled();

  markAnswer(rerender);
  await waitFor(() => expect(fetchSharingState).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: 'Share my answers' })).toBeNull();
});

it('shows the notice with the age line, the removal list and the automatic sharing', async () => {
  vi.mocked(fetchSharingState).mockResolvedValue(state(null));
  const { rerender } = render(<StudentSharingAfterMarking hasResult={false} />);
  markAnswer(rerender);
  const notice = (await screen.findByRole('region', { name: "Learn from each other's writing" }))
    .textContent;
  expect(notice).toMatch(/aged 15 and over/);
  expect(notice).toMatch(/street addresses and social media/);
  expect(notice).toMatch(/shared automatically, so read it over before you mark it/);
  expect(notice).toMatch(/patterns in shared answers/);
});
