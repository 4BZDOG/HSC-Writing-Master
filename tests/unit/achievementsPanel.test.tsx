import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import AchievementsPanel from '../../components/AchievementsPanel';
import { buildAchievements, nextAchievementOf } from '../../utils/achievements';
import type { UserStats } from '../../types';

afterEach(cleanup);

const stats = (patch: Partial<UserStats>): UserStats => ({
  xp: 0,
  level: 1,
  questionsAnswered: 0,
  totalWordsWritten: 0,
  averageBand: 0,
  streakDays: 0,
  lastActive: 0,
  ...patch,
});

/** The tab's content for a student with 39 answers, 2,000 words and a 5-day streak. */
const render39 = (tier = 1) => {
  const achievements = buildAchievements(
    stats({ questionsAnswered: 39, totalWordsWritten: 2000, streakDays: 5, averageBand: 2.33 })
  );
  return render(
    <AchievementsPanel
      achievements={achievements}
      nextAchievement={nextAchievementOf(achievements)}
      tier={tier}
    />
  );
};

describe('the achievements tab', () => {
  it('says how many of the set are held, in words and on the rail', () => {
    render39();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText(/of 8 unlocked/)).toBeTruthy();
  });

  it('gives every achievement a tile, one list item each', () => {
    const { container } = render39();
    expect(container.querySelectorAll('li.achievement-card')).toHaveLength(8);
  });

  it('marks held achievements as unlocked and the rest with their progress', () => {
    render39();
    expect(screen.getAllByText('Unlocked')).toHaveLength(4);
    expect(screen.getByText('39/100')).toBeTruthy();
    expect(screen.getByText('2.3/5')).toBeTruthy();
  });

  it('names the closest achievement in the summary', () => {
    render39();
    const closest = screen.getByText(/Closest to unlocking:/);
    expect(closest.textContent).toContain('Marathon');
    expect(closest.textContent).toContain('5 of 7');
  });

  it('takes the level band for its held medals, and the rail is hidden from assistive tech', () => {
    const { container } = render39(3);
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.getPropertyValue('--band-rgb')).not.toBe('');
    const rail = container.querySelector('.grow-x')?.parentElement;
    expect(rail?.getAttribute('aria-hidden')).toBe('true');
  });

  it('keeps progress as a bar, never as a ring', () => {
    const { container } = render39();
    expect(container.querySelector('[stroke-dasharray]')).toBeNull();
    expect(container.querySelector('.achievement-ring')).toBeNull();
  });

  it('shows a student who has held everything without a closest-to-unlocking line', () => {
    const all = buildAchievements(
      stats({ questionsAnswered: 100, totalWordsWritten: 10000, streakDays: 7, averageBand: 5 })
    );
    render(<AchievementsPanel achievements={all} tier={2} />);
    expect(screen.getAllByText('Unlocked')).toHaveLength(8);
    expect(screen.queryByText(/Closest to unlocking:/)).toBeNull();
  });
});
