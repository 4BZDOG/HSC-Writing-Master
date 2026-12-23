import React from 'react';
import { describe, it, expect, afterEach, vi, beforeEach, afterAll } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import MilestoneCelebration from '../../components/MilestoneCelebration';
import { announceMilestones, type Milestone } from '../../utils/achievements';

/**
 * The card that says a marked answer has earned a level or an achievement. It
 * is one status region, one card at a time, and it goes on its own. The burst
 * around the medal is decoration; the words on the card carry the news.
 */

const SHOW_MS = 6000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

afterAll(() => {
  vi.useRealTimers();
});

const level = (n: number): Milestone => ({ kind: 'level', level: n, xpToNext: 60 });
const achievement = (title: string): Milestone => ({
  kind: 'achievement',
  id: title.toLowerCase().replace(/\s+/g, '-'),
  title,
  icon: '🎓',
  description: 'Complete 10 evaluations.',
  level: 6,
});

describe('the milestone card', () => {
  it('says a new level, with the XP to the next one', () => {
    render(<MilestoneCelebration />);
    act(() => announceMilestones([level(6)]));
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.getByText('Level 6 reached')).toBeTruthy();
    expect(screen.getByText('60 XP to Level 7.')).toBeTruthy();
  });

  it('names an achievement with its description', () => {
    render(<MilestoneCelebration />);
    act(() => announceMilestones([achievement('Scholar')]));
    expect(screen.getByText('Achievement unlocked')).toBeTruthy();
    expect(screen.getByText('Scholar')).toBeTruthy();
    expect(screen.getByText('Complete 10 evaluations.')).toBeTruthy();
  });

  it('shows one card at a time, and the next when the first has gone', () => {
    render(<MilestoneCelebration />);
    act(() => announceMilestones([level(6), achievement('Scholar')]));
    expect(screen.getByText('Level 6 reached')).toBeTruthy();
    expect(screen.queryByText('Scholar')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(SHOW_MS);
    });
    expect(screen.queryByText('Level 6 reached')).toBeNull();
    expect(screen.getByText('Scholar')).toBeTruthy();
  });

  it('goes on its own after a few seconds', () => {
    render(<MilestoneCelebration />);
    act(() => announceMilestones([level(2)]));
    act(() => {
      vi.advanceTimersByTime(SHOW_MS + 10);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('can be dismissed by its button', () => {
    render(<MilestoneCelebration />);
    act(() => announceMilestones([level(2)]));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps a burst of milestones to the first three, so a flood cannot build a backlog', () => {
    render(<MilestoneCelebration />);
    act(() =>
      announceMilestones([
        achievement('One'),
        achievement('Two'),
        achievement('Three'),
        achievement('Four'),
      ])
    );
    act(() => {
      vi.advanceTimersByTime(SHOW_MS);
    });
    act(() => {
      vi.advanceTimersByTime(SHOW_MS);
    });
    expect(screen.getByText('Three')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(SHOW_MS);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
