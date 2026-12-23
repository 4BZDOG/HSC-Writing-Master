import { describe, it, expect, vi } from 'vitest';
import {
  ACHIEVEMENT_DEFS,
  announceMilestones,
  buildAchievements,
  milestonesEarned,
  nextAchievementOf,
  shownProgress,
  subscribeMilestones,
  type Milestone,
} from '../../utils/achievements';
import { applyEvaluation } from '../../utils/progression';
import type { UserStats } from '../../types';

const blank: UserStats = {
  xp: 0,
  level: 1,
  questionsAnswered: 0,
  totalWordsWritten: 0,
  averageBand: 0,
  streakDays: 0,
  lastActive: 0,
};

const withStats = (patch: Partial<UserStats>): UserStats => ({ ...blank, ...patch });

describe('the achievement list', () => {
  it('lists the eight achievements in the order the profile has always shown them', () => {
    expect(ACHIEVEMENT_DEFS.map((d) => d.title)).toEqual([
      'First Steps',
      'Scholar',
      'Centurion',
      'Eloquent',
      'Novelist',
      'Persistent',
      'Marathon',
      'High Achiever',
    ]);
  });

  it('reads each one from the stat it counts', () => {
    const stats = withStats({
      questionsAnswered: 12,
      totalWordsWritten: 1500,
      streakDays: 3,
      averageBand: 4,
    });
    const byId = Object.fromEntries(buildAchievements(stats).map((a) => [a.id, a]));
    expect(byId['dedicated']).toMatchObject({ unlocked: true, progress: 10, goal: 10 });
    expect(byId['centurion']).toMatchObject({ unlocked: false, progress: 12, goal: 100 });
    expect(byId['wordsmith']).toMatchObject({ unlocked: true, progress: 1000 });
    expect(byId['streaker']).toMatchObject({ unlocked: true, progress: 3 });
    expect(byId['marathon']).toMatchObject({ unlocked: false, progress: 3, goal: 7 });
    expect(byId['high-achiever']).toMatchObject({ unlocked: false, progress: 4, goal: 5 });
  });

  it('caps progress at the goal and never reports a fraction above one', () => {
    const [first] = buildAchievements(withStats({ questionsAnswered: 50 }));
    expect(first).toMatchObject({ unlocked: true, progress: 1, fraction: 1 });
    const centurion = buildAchievements(withStats({ questionsAnswered: 50 }))[2];
    expect(centurion.fraction).toBeCloseTo(0.5);
  });

  it('treats a missing or broken figure as nothing, rather than NaN', () => {
    const broken = withStats({ averageBand: Number.NaN });
    const high = buildAchievements(broken).find((a) => a.id === 'high-achiever');
    expect(high).toMatchObject({ unlocked: false, progress: 0, fraction: 0 });
  });

  it('names the unfinished achievement closest to done, not the one furthest away', () => {
    // 2 of 10 is 20%; 5 of 7 is 71%. Marathon is the closer one.
    const next = nextAchievementOf(
      buildAchievements(withStats({ questionsAnswered: 2, streakDays: 5 }))
    );
    expect(next?.title).toBe('Marathon');
  });

  it('has no next achievement once everything is held', () => {
    const all = withStats({
      questionsAnswered: 100,
      totalWordsWritten: 10000,
      streakDays: 7,
      averageBand: 5,
    });
    expect(nextAchievementOf(buildAchievements(all))).toBeUndefined();
  });
});

describe('shown progress', () => {
  it('keeps a whole count whole', () => {
    expect(shownProgress(39)).toBe('39');
  });

  it('rounds a fraction down to one decimal, so a goal is never read as reached early', () => {
    expect(shownProgress(2.33)).toBe('2.3');
    expect(shownProgress(4.96)).toBe('4.9');
  });
});

describe('what a marked answer has just earned', () => {
  it('reports a new level once XP crosses the boundary', () => {
    // 95 XP to 105 XP: level 1 to level 2.
    const before = withStats({ xp: 95, level: 1, questionsAnswered: 5 });
    const after = applyEvaluation(before, { band: 4, wordCount: 200 });
    const earned = milestonesEarned(before, after);
    expect(earned).toContainEqual(
      expect.objectContaining({ kind: 'level', level: 2, xpToNext: 100 - (after.xp % 100) })
    );
  });

  it('reports no level when the answer stays inside the current one', () => {
    const before = withStats({ xp: 10, level: 1, questionsAnswered: 1 });
    const after = applyEvaluation(before, { band: 3, wordCount: 100 });
    expect(milestonesEarned(before, after).some((m) => m.kind === 'level')).toBe(false);
  });

  it('reports the first answer as First Steps, and only once', () => {
    const before = withStats({});
    const first = applyEvaluation(before, { band: 3, wordCount: 100 });
    const firstEarned = milestonesEarned(before, first).filter(
      (m): m is Extract<Milestone, { kind: 'achievement' }> => m.kind === 'achievement'
    );
    expect(firstEarned.map((m) => m.title)).toEqual(['First Steps']);

    const second = applyEvaluation(first, { band: 3, wordCount: 100 });
    expect(
      milestonesEarned(first, second).filter(
        (m) => m.kind === 'achievement' && m.title === 'First Steps'
      )
    ).toHaveLength(0);
  });

  it('carries the student level, which sets the card its band', () => {
    // The tenth answer earns Scholar, and carries the student up to level 6.
    const before = withStats({ xp: 490, level: 5, questionsAnswered: 9 });
    const after = applyEvaluation(before, { band: 4, wordCount: 100 });
    const achievement = milestonesEarned(before, after).find((m) => m.kind === 'achievement');
    expect(achievement).toMatchObject({ kind: 'achievement', title: 'Scholar', level: 6 });
  });

  it('reports nothing for an answer that changes no milestone', () => {
    const before = withStats({ xp: 10, level: 1, questionsAnswered: 1, totalWordsWritten: 100 });
    const after = applyEvaluation(before, { band: 3, wordCount: 50 });
    expect(milestonesEarned(before, after)).toEqual([]);
  });
});

describe('announcing milestones to the celebration', () => {
  it('delivers them to a subscriber, and stops once unsubscribed', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMilestones(listener);
    const milestone: Milestone = { kind: 'level', level: 2, xpToNext: 100 };
    announceMilestones([milestone]);
    expect(listener).toHaveBeenCalledWith([milestone]);

    unsubscribe();
    announceMilestones([milestone]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('says nothing when there is nothing to say', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMilestones(listener);
    announceMilestones([]);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });
});
