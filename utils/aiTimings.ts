import type { AiWait } from '../services/aiCore';
import { safeGetItem, safeSetItem, STORAGE_KEYS } from './storageUtils';

/**
 * How long this device's own AI waits have taken, so a waiting student is told what is usual
 * from what happened, not from a guess written into the app.
 */
type Timings = Partial<Record<AiWait, number[]>>;

/** Enough to be typical, few enough to follow a change of model. */
const KEEP = 9;
/** Below this many, one slow answer would pass for the usual. */
const ENOUGH = 3;

const isTimings = (data: Timings): boolean =>
  !!data &&
  typeof data === 'object' &&
  Object.values(data).every((times) => Array.isArray(times) && times.every(Number.isFinite));

const read = (): Timings => safeGetItem<Timings>(STORAGE_KEYS.AI_TIMINGS, {}, isTimings);

export const recordWait = (wait: AiWait, ms: number): void => {
  const timings = read();
  const seconds = Math.max(1, Math.round(ms / 1000));
  safeSetItem(STORAGE_KEYS.AI_TIMINGS, {
    ...timings,
    [wait]: [...(timings[wait] ?? []), seconds].slice(-KEEP),
  });
};

/** The middle one of the recent times, to the nearest 5 seconds. Null until there are enough. */
export const usualWait = (wait: AiWait): number | null => {
  const times = [...(read()[wait] ?? [])].sort((a, b) => a - b);
  if (times.length < ENOUGH) return null;
  return Math.max(5, Math.round(times[Math.floor(times.length / 2)] / 5) * 5);
};
