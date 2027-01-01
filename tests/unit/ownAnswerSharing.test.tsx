import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SampleAnswersAccordion from '../../components/SampleAnswersAccordion';
import {
  answerSharingQuestion,
  fetchPromptSharing,
  shareImprovedWork,
  shareOwnResponse,
  type PromptSharing,
} from '../../services/studentSharingService';
import { ownShareStatus } from '../../utils/ownAnswerSharing';
import type { Prompt, SampleAnswer } from '../../types';

/**
 * A student's own answers in the Sample answers panel: whether other students can read
 * each one, and the button that shares it later (schema §40). The server makes every
 * decision; what matters here is that the panel never says "private" of a shared answer,
 * and that nothing is sent before the student has said yes.
 */

vi.mock('../../services/geminiService', () => ({
  generateSampleAnswer: vi.fn(),
  reviseSampleAnswer: vi.fn(),
}));
vi.mock('../../services/studentSharingService', () => ({
  answerSharingQuestion: vi.fn(),
  fetchPromptSharing: vi.fn(),
  fetchSharingState: vi.fn(),
  shareImprovedWork: vi.fn(),
  shareOwnResponse: vi.fn(),
}));

const MARKED = '2027-01-01T02:00:00.000Z';
const LATER = '2027-01-01T02:00:05.000Z';

const own = (over: Partial<SampleAnswer> = {}): SampleAnswer => ({
  id: 'mine',
  answer: 'My own answer about the membrane.',
  mark: 4,
  band: 2,
  source: 'USER',
  authorship: 'human',
  savedAt: Date.parse(MARKED),
  ...over,
});
const improved = (over: Partial<SampleAnswer> = {}): SampleAnswer =>
  own({
    id: 'better',
    answer: 'A lifted answer about the membrane.',
    mark: 6,
    source: 'AI',
    authorship: 'ai-human',
    derivedFromStudent: true,
    ...over,
  });
const state = (over: Partial<PromptSharing> = {}): PromptSharing => ({
  student: true,
  on: false,
  askedAt: null,
  under15: false,
  latestDraft: own().answer,
  latestMarkedAt: MARKED,
  copies: [],
  ...over,
});
const copy = (over = {}) => ({
  kind: 'response' as const,
  status: 'approved',
  sharedAt: LATER,
  answer: 'My own answer about the [name].',
  ...over,
});

describe('where an own answer stands', () => {
  const status = (sample: SampleAnswer, sharing: PromptSharing | null, all = [sample]) =>
    ownShareStatus(sample, all, sharing);

  it('says nothing about other answers, other roles or an unread state', () => {
    expect(status(own({ savedAt: undefined }), state())).toBeNull();
    expect(status(own(), state({ student: false }))).toBeNull();
    expect(status(own(), null)).toBeNull();
  });

  it('calls a copy made since the marking this answer, although its text was redacted', () => {
    expect(status(own(), state({ copies: [copy()] }))).toBe('shared');
    expect(status(own(), state({ copies: [copy({ status: 'pending' })] }))).toBe('checking');
    expect(status(own(), state({ copies: [copy({ status: 'rejected' })] }))).toBe('declined');
  });

  it('lets a newer answer be shared over the copy of an earlier one', () => {
    const before = copy({ sharedAt: '2026-12-31T02:00:00.000Z' });
    expect(status(own(), state({ copies: [before] }))).toBe('can-share');
  });

  it('offers only the latest answer, and only the student’s own words', () => {
    expect(status(own(), state())).toBe('can-share');
    expect(status(own({ answer: 'An earlier attempt.' }), state())).toBe('older');
    expect(status(own({ authorship: 'ai-human' }), state())).toBe('ai-wording');
    expect(status(own(), state({ under15: true }))).toBe('private');
  });

  it('treats the newest improved version the same way', () => {
    const old = improved({ id: 'old', savedAt: Date.parse(MARKED) - 60_000 });
    expect(status(improved(), state(), [old, improved()])).toBe('can-share');
    expect(status(old, state(), [old, improved()])).toBe('older');
    expect(status(improved(), state({ copies: [copy({ kind: 'improved' })] }))).toBe('shared');
  });
});

describe('the share button in the panel', () => {
  const openMine = async (sample = own()) => {
    render(
      <SampleAnswersAccordion
        prompt={
          {
            id: 'p-share',
            question: 'Explain how the cell membrane regulates transport.',
            verb: 'EXPLAIN',
            totalMarks: 6,
            keywords: [],
            markingCriteria: '',
            sampleAnswers: [sample],
          } as unknown as Prompt
        }
        onSampleAnswerGenerated={vi.fn()}
        onDeleteSampleAnswer={vi.fn()}
        onUpdateSampleAnswer={vi.fn()}
        userRole="user"
        defaultCollapsed={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${sample.mark}/6 marks`) }));
    await waitFor(() => expect(fetchPromptSharing).toHaveBeenCalledWith('p-share'));
  };
  const press = async () =>
    fireEvent.click(await screen.findByRole('button', { name: 'Share this answer' }));

  beforeEach(() => {
    vi.resetAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    vi.mocked(shareOwnResponse).mockResolvedValue({ shared: true, status: 'approved' });
  });
  afterEach(cleanup);

  it('asks for the yes and the age first, then shares', async () => {
    vi.mocked(fetchPromptSharing).mockResolvedValue(state());
    vi.mocked(answerSharingQuestion).mockResolvedValue(true);
    await openMine();
    expect(await screen.findByText('Yours · not shared')).toBeTruthy();
    expect(screen.getByText(/^Private\. Other students can’t see this answer/)).toBeTruthy();

    await press();
    expect(shareOwnResponse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Share my answers' }));
    vi.mocked(fetchPromptSharing).mockResolvedValue(state({ on: true, askedAt: LATER }));
    vi.mocked(shareOwnResponse).mockImplementation(async () => {
      vi.mocked(fetchPromptSharing).mockResolvedValue(
        state({ on: true, askedAt: LATER, copies: [copy()] })
      );
      return { shared: true, status: 'approved' };
    });
    fireEvent.click(screen.getByRole('button', { name: "Yes, I'm 15 or older" }));

    expect(await screen.findByText(/Thanks for sharing/)).toBeTruthy();
    expect(shareOwnResponse).toHaveBeenCalledWith('p-share');
    expect(screen.getByText('Yours · shared')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share this answer' })).toBeNull();
  });

  it('sends nothing on "Not now", or for a student under 15', async () => {
    vi.mocked(fetchPromptSharing).mockResolvedValue(state());
    vi.mocked(answerSharingQuestion).mockResolvedValue(true);
    await openMine();
    await press();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await press();
    fireEvent.click(screen.getByRole('button', { name: 'Share my answers' }));
    vi.mocked(fetchPromptSharing).mockResolvedValue(state({ under15: true, askedAt: LATER }));
    fireEvent.click(screen.getByRole('button', { name: "No, I'm under 15" }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Yours · private')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share this answer' })).toBeNull();
    expect(shareOwnResponse).not.toHaveBeenCalled();
  });

  it('says what to do when the server refuses', async () => {
    vi.mocked(fetchPromptSharing).mockResolvedValue(state({ on: true, askedAt: MARKED }));
    vi.mocked(shareOwnResponse).mockResolvedValue({ shared: false, reason: 'rate-limited' });
    await openMine();
    await press();
    expect(await screen.findByText(/Try this one again in about 10 minutes/)).toBeTruthy();
    vi.mocked(shareOwnResponse).mockResolvedValue({ shared: false, reason: 'before-notice' });
    await press();
    expect(await screen.findByText(/Mark it again to share it/)).toBeTruthy();
  });

  it('shares an improved version as one, with its mark', async () => {
    vi.mocked(fetchPromptSharing).mockResolvedValue(state({ on: true, askedAt: MARKED }));
    vi.mocked(shareImprovedWork).mockResolvedValue({ shared: true, status: 'pending' });
    await openMine(improved());
    await press();
    expect(await screen.findByText(/once it has been checked/)).toBeTruthy();
    expect(shareImprovedWork).toHaveBeenCalledWith('p-share', {
      text: improved().answer,
      mark: 6,
      band: 2,
    });
  });

  it('says nothing about sharing when the state cannot be read', async () => {
    vi.mocked(fetchPromptSharing).mockResolvedValue(null);
    await openMine();
    expect(screen.getByText('Yours')).toBeTruthy();
    expect(screen.queryByText(/Private/)).toBeNull();
  });
});
