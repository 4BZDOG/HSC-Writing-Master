import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { subscribeMilestones, type Milestone } from '../utils/achievements';
import { getBandInkRgb, getBandRgb } from '../utils/renderUtils';

/**
 * The band custom properties a band-coloured element reads. It is written here,
 * not imported from ProfileCharts: that module belongs to the lazy profile chunk,
 * and this card is part of the first load, which must not wait for it.
 */
const bandStyle = (tier: number): React.CSSProperties =>
  ({
    '--band-rgb': getBandRgb(tier),
    '--band-ink': getBandInkRgb(tier),
  }) as React.CSSProperties;

/**
 * The moment a marked answer earns a level or an achievement.
 *
 * It shows where the student is already looking: the answer has just come back,
 * and the feedback is opening beside it. A card drops in with its medal, the
 * medal pops, a ring bursts out and a few dots fly from it. Then it goes on its
 * own after a few seconds, or when it is dismissed. The words on the card say
 * the same thing as the motion, so nothing depends on the decoration.
 *
 * One at a time. A marking can earn a level and an achievement together, and
 * they queue rather than stack. The card is an aria-live status, polite, so a
 * screen reader reads it without cutting across the feedback.
 */

/** How long a card stays before it goes on its own. */
const SHOW_MS = 6000;
/** The most milestones held at once. A burst beyond this is not a real flow. */
const MAX_QUEUE = 3;
/** Twelve dots, a thirtieth of a turn apart, with every other one in gold. */
const DOTS = Array.from({ length: 12 }, (_, i) => ({
  angle: i * 30,
  colour: i % 2 === 0 ? 'band' : 'gold',
}));

interface Entry {
  seq: number;
  milestone: Milestone;
}

/** The band a milestone wears: the same tier the profile's head uses for its level. */
const tierFor = (level: number): number => Math.min(6, Math.max(1, Math.ceil(level / 5)));

const milestoneText = (m: Milestone): { kicker: string; title: string; detail: string } =>
  m.kind === 'level'
    ? {
        kicker: 'Level up',
        title: `Level ${m.level} reached`,
        detail: `${m.xpToNext} XP to Level ${m.level + 1}.`,
      }
    : {
        kicker: 'Achievement unlocked',
        title: m.title,
        detail: m.description,
      };

const MilestoneCard: React.FC<{ entry: Entry; onDismiss: () => void }> = ({ entry, onDismiss }) => {
  const { milestone: m } = entry;
  const { level } = m;
  const tier = tierFor(level);
  const text = milestoneText(m);
  return (
    <div
      role="status"
      aria-live="polite"
      style={bandStyle(tier)}
      className="milestone-card pointer-events-auto relative w-full sm:w-[360px] overflow-hidden rounded-panel border border-slate-300 bg-surface shadow-lg dark:border-white/10"
    >
      <div className="flex items-center gap-5 p-5 pr-14">
        <div className="relative shrink-0 w-16 h-16">
          <span
            aria-hidden="true"
            className="milestone-ring absolute -inset-1 rounded-[1.25rem] border-2 border-[rgb(var(--band-rgb))]"
          />
          {DOTS.map((dot) => (
            <span
              key={dot.angle}
              aria-hidden="true"
              className="milestone-dot"
              style={
                {
                  '--a': `${dot.angle}deg`,
                  '--dot': dot.colour === 'gold' ? 'rgb(251 191 36)' : 'rgb(var(--band-rgb))',
                } as React.CSSProperties
              }
            />
          ))}
          <div className="milestone-medal relative w-16 h-16 rounded-tile band-solid band-glow flex items-center justify-center">
            {m.kind === 'level' ? (
              <span aria-hidden="true" className="text-2xl font-black tabular-nums">
                {m.level}
              </span>
            ) : (
              <span aria-hidden="true" className="text-3xl">
                {m.icon}
              </span>
            )}
          </div>
        </div>

        <div className="min-w-0">
          <p className="t-label text-secondary">{text.kicker}</p>
          <p className="t-display mt-0.5 text-lg tracking-tight text-primary break-words">
            {text.title}
          </p>
          <p className="mt-0.5 text-sm leading-relaxed text-secondary">{text.detail}</p>
        </div>
      </div>

      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="absolute top-2 right-2 flex items-center justify-center min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-1.5 rounded-lg text-muted can-hover:hover:text-primary can-hover:hover:bg-black/5 dark:can-hover:hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))]"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
};

/**
 * Mounted once, at the root. It listens for milestones from anywhere in the app
 * and shows them one at a time.
 */
const MilestoneCelebration: React.FC = () => {
  const [queue, setQueue] = useState<Entry[]>([]);
  const seq = useRef(0);

  useEffect(
    () =>
      subscribeMilestones((milestones) => {
        setQueue((prev) => {
          const added = milestones.map((milestone) => ({ seq: seq.current++, milestone }));
          return [...prev, ...added].slice(0, MAX_QUEUE);
        });
      }),
    []
  );

  const current = queue[0];

  // The timer belongs to the card on screen, so a card that arrives behind it
  // does not restart the countdown.
  useEffect(() => {
    if (!current) return;
    const timer = window.setTimeout(() => setQueue((prev) => prev.slice(1)), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [current]);

  if (!current || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:bottom-4 sm:right-4 z-toast flex justify-center sm:justify-end pointer-events-none">
      <MilestoneCard
        key={current.seq}
        entry={current}
        onDismiss={() => setQueue((prev) => prev.slice(1))}
      />
    </div>,
    document.body
  );
};

export default MilestoneCelebration;
