import type { UserStats } from '../types';
import { XP_PER_LEVEL, levelForXp } from './progression';

/**
 * The achievements a student can earn, and what each one counts.
 *
 * One list, read by the profile's Achievements tab and by the milestone
 * celebration that fires the moment a marked answer earns one. Before this
 * lived in the profile modal, so the celebration could not know what counted
 * as earned without copying the rules.
 *
 * KEEP THIS FILE IMPORT-LIGHT. It is read by the profile, the evaluation hook
 * and the celebration, so it depends on the progression curve and nothing else.
 */

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
  icon: string;
  /** The figure the achievement counts, read from the student's stats. */
  measure: (stats: UserStats) => number;
  /** The figure at which it is earned. */
  goal: number;
}

export interface Achievement extends AchievementDef {
  unlocked: boolean;
  /** The measure, capped at the goal: what the tile shows as done so far. */
  progress: number;
  /** 0–1, for a bar or a ring. */
  fraction: number;
}

export const ACHIEVEMENT_DEFS: readonly AchievementDef[] = [
  {
    id: 'first-steps',
    title: 'First Steps',
    description: 'Complete your first evaluation.',
    icon: '🚀',
    measure: (s) => s.questionsAnswered,
    goal: 1,
  },
  {
    id: 'dedicated',
    title: 'Scholar',
    description: 'Complete 10 evaluations.',
    icon: '🎓',
    measure: (s) => s.questionsAnswered,
    goal: 10,
  },
  {
    id: 'centurion',
    title: 'Centurion',
    description: 'Complete 100 evaluations.',
    icon: '💯',
    measure: (s) => s.questionsAnswered,
    goal: 100,
  },
  {
    id: 'wordsmith',
    title: 'Eloquent',
    description: 'Write 1,000 words total.',
    icon: '✒️',
    measure: (s) => s.totalWordsWritten,
    goal: 1000,
  },
  {
    id: 'novelist',
    title: 'Novelist',
    description: 'Write 10,000 words total.',
    icon: '📖',
    measure: (s) => s.totalWordsWritten,
    goal: 10000,
  },
  {
    id: 'streaker',
    title: 'Persistent',
    description: 'Reach a 3-day streak.',
    icon: '🔥',
    measure: (s) => s.streakDays,
    goal: 3,
  },
  {
    id: 'marathon',
    title: 'Marathon',
    description: 'Reach a 7-day streak.',
    icon: '⚡',
    measure: (s) => s.streakDays,
    goal: 7,
  },
  {
    id: 'high-achiever',
    title: 'High Achiever',
    description: 'Reach Band 5 average.',
    icon: '🏆',
    measure: (s) => s.averageBand,
    goal: 5,
  },
];

/** Every achievement with its state for these stats, in the order they are listed. */
export const buildAchievements = (stats: UserStats): Achievement[] =>
  ACHIEVEMENT_DEFS.map((def) => {
    const value = Number.isFinite(def.measure(stats)) ? def.measure(stats) : 0;
    return {
      ...def,
      unlocked: value >= def.goal,
      progress: Math.min(def.goal, value),
      fraction: Math.min(1, Math.max(0, value / def.goal)),
    };
  });

/**
 * The unfinished achievement closest to done: the one the profile's "closest to
 * unlocking" line names. Ordered by proportion complete, so a student two
 * answers off Scholar is pointed at Scholar rather than at Novelist.
 */
export const nextAchievementOf = (achievements: readonly Achievement[]): Achievement | undefined =>
  achievements.filter((a) => !a.unlocked).sort((a, b) => b.fraction - a.fraction)[0];

/**
 * An achievement's progress as the reader sees it. A count is whole, but the
 * average band is not, and "2.33/5" was printed beside a goal of 5 bands. One
 * decimal, rounded DOWN, so a value just short of its goal never reads as
 * reached (4.96 is "4.9/5", not "5.0/5").
 */
export const shownProgress = (value: number): string =>
  Number.isInteger(value) ? String(value) : (Math.floor(value * 10 + 1e-9) / 10).toFixed(1);

/** A thing the student has just earned, to be celebrated. */
export type Milestone =
  | { kind: 'level'; level: number; xpToNext: number }
  | {
      kind: 'achievement';
      id: string;
      title: string;
      icon: string;
      description: string;
      /** The student's level when it was earned, which sets the card's band. */
      level: number;
    };

/**
 * What changed between two states of a student's stats that is worth a
 * celebration: a new level, and each achievement the change has just unlocked.
 *
 * Pure. The caller decides when to show it. A level is reported once, at the
 * highest level reached, because a single marking can not move a student up
 * more than a level and a jump would otherwise read as two celebrations.
 */
export const milestonesEarned = (before: UserStats, after: UserStats): Milestone[] => {
  const milestones: Milestone[] = [];
  const beforeLevel = levelForXp(Math.max(0, before.xp));
  const afterXp = Math.max(0, after.xp);
  const afterLevel = levelForXp(afterXp);
  if (afterLevel > beforeLevel) {
    milestones.push({
      kind: 'level',
      level: afterLevel,
      xpToNext: XP_PER_LEVEL - (afterXp % XP_PER_LEVEL),
    });
  }
  const was = new Map(buildAchievements(before).map((a) => [a.id, a.unlocked]));
  for (const a of buildAchievements(after)) {
    if (a.unlocked && !was.get(a.id)) {
      milestones.push({
        kind: 'achievement',
        id: a.id,
        title: a.title,
        icon: a.icon,
        description: a.description,
        level: levelForXp(afterXp),
      });
    }
  }
  return milestones;
};

type Listener = (milestones: Milestone[]) => void;
const listeners = new Set<Listener>();

/** Announce milestones to whichever celebration host is on screen. */
export const announceMilestones = (milestones: Milestone[]): void => {
  if (milestones.length === 0) return;
  listeners.forEach((listener) => listener(milestones));
};

/** Listen for milestones. Returns the unsubscribe. */
export const subscribeMilestones = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
