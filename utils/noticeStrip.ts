/**
 * A notice on the writing card: one line under the definition row, with one button. The tone is
 * its ground. The card has a fixed height, so anything longer opens in a dialog.
 */
const STRIP =
  'flex flex-shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t px-5 py-2 sm:px-6 text-sm leading-snug';

/** Something to know. */
export const NOTICE_NEUTRAL = `${STRIP} border-slate-300 dark:border-white/10 bg-surface-elevated text-[rgb(var(--color-text-secondary))]`;

/** Something waiting on the student's choice. */
export const NOTICE_TO_DO = `${STRIP} border-amber-300 bg-amber-100 text-amber-950 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-100`;

/** Something that failed. */
export const NOTICE_FAILED = `${STRIP} border-red-300 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200`;
