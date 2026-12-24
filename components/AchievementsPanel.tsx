import React from 'react';
import { Lock } from 'lucide-react';
import type { Achievement } from '../utils/achievements';
import { shownProgress } from '../utils/achievements';
import { BAND_FILL, PROFILE_CARD, bandVars } from './ProfileCharts';

/** An unfinished achievement's bar: the band ink, as the profile's own bars are. */
const BAR_FILL_CLASS = 'bg-[rgb(var(--band-ink))] dark:bg-[rgb(var(--band-rgb))]';

/**
 * The profile's Achievements tab: how many of the set a student holds, the order
 * they come in, and each one's medal.
 *
 * An unlocked medal takes the profile's level band, so the tab wears the same
 * colour as the head above it. A locked medal is a quiet well with a lock. Progress
 * is a bar, as it has always been here, not a ring. The bars and the rail grow in
 * turn on arrival, and a sheen crosses an unlocked medal on hover. All of it is
 * decoration over text that says the same thing, and the motion is switched off
 * under reduced motion (index.css).
 */

export interface AchievementsPanelProps {
  achievements: Achievement[];
  /** The unfinished achievement closest to done, if any is left. */
  nextAchievement?: Achievement;
  /** The profile's level tier (1–6), which the unlocked medals take as their band. */
  tier: number;
}

const AchievementTile: React.FC<{ achievement: Achievement; index: number }> = ({
  achievement: a,
  index,
}) => {
  const pct = Math.round(Math.min(1, Math.max(0, a.fraction)) * 100);
  return (
    <li
      className={`achievement-card ${PROFILE_CARD} p-4 sm:p-5 flex flex-col gap-4 transition-shadow duration-200 can-hover:hover:shadow-lg`}
      style={{ '--i': index } as React.CSSProperties}
    >
      <div
        className={`w-14 h-14 rounded-tile flex items-center justify-center text-2xl ${
          a.unlocked ? 'band-solid band-glow achievement-medal' : 'bg-surface-inset dark:bg-white/5'
        }`}
      >
        {a.unlocked ? (
          <span aria-hidden="true">{a.icon}</span>
        ) : (
          <Lock className="w-4 h-4 text-muted" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0">
        <h4 className="text-sm font-bold text-primary">{a.title}</h4>
        <p
          className={`t-label tabular-nums mt-0.5 ${
            a.unlocked ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted'
          }`}
        >
          {a.unlocked ? 'Unlocked' : `${shownProgress(a.progress)}/${a.goal}`}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-secondary">{a.description}</p>
      </div>
      <div
        className="h-1.5 rounded-full overflow-hidden bg-slate-200 dark:bg-white/10"
        aria-hidden="true"
      >
        <div
          className={`grow-x h-full rounded-full ${
            a.unlocked ? 'bg-emerald-600 dark:bg-emerald-400' : BAR_FILL_CLASS
          }`}
          style={{ width: `${pct}%`, '--i': index } as React.CSSProperties}
        />
      </div>
    </li>
  );
};

const AchievementsPanel: React.FC<AchievementsPanelProps> = ({
  achievements,
  nextAchievement,
  tier,
}) => {
  const unlockedCount = achievements.filter((a) => a.unlocked).length;
  return (
    <div style={bandVars(tier)} className="space-y-5">
      <section aria-labelledby="achievements-summary-heading" className={PROFILE_CARD}>
        <h3 id="achievements-summary-heading" className="sr-only">
          Achievements summary
        </h3>
        <div className="grid gap-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-8">
          <p className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="font-black text-4xl tabular-nums text-primary leading-none">
              {unlockedCount}
            </span>
            <span className="t-label text-secondary">of {achievements.length} unlocked</span>
          </p>

          <div className="min-w-0 space-y-3">
            {/* The rail is the same story as the count, drawn: one segment per
                achievement, lit when it is held. The count above carries the words. */}
            <div className="flex gap-1.5" aria-hidden="true">
              {achievements.map((a, i) => (
                <span
                  key={a.id}
                  className={`grow-x block h-2.5 flex-1 rounded-full ${
                    a.unlocked ? BAND_FILL : 'bg-slate-200 dark:bg-white/10'
                  }`}
                  style={{ '--i': i } as React.CSSProperties}
                />
              ))}
            </div>
            {nextAchievement && (
              <p className="text-sm leading-relaxed text-secondary">
                Closest to unlocking:{' '}
                <span className="font-bold text-primary">{nextAchievement.title}</span> —{' '}
                {nextAchievement.description.replace(/\.$/, '')}. You&apos;re at{' '}
                <span className="font-bold tabular-nums text-primary">
                  {shownProgress(nextAchievement.progress)} of {nextAchievement.goal}
                </span>
                .
              </p>
            )}
          </div>
        </div>
      </section>

      <ul className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-4">
        {achievements.map((a, i) => (
          <AchievementTile key={a.id} achievement={a} index={i} />
        ))}
      </ul>
    </div>
  );
};

export default AchievementsPanel;
