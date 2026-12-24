/** The studio's buttons, drawn the same way in the action bar and in the question panel. */
const BASE =
  't-label h-11 sm:h-10 px-3 sm:px-4 rounded-xl border transition-all active:scale-[0.98] flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100';

/** The one filled button of its row. */
export const STUDIO_PRIMARY = `${BASE} border-transparent bg-gradient-to-r from-emerald-700 to-teal-700 text-white shadow-lg hover:shadow-emerald-500/30 disabled:grayscale disabled:shadow-none`;

export const STUDIO_SECONDARY = `${BASE} bg-white/5 light:bg-surface border-white/15 light:border-slate-400 text-slate-200 light:text-slate-800 hover:bg-white/10 light:hover:bg-slate-100`;

/** A button that appears only when there is something waiting behind it. */
export const STUDIO_WAITING = `${BASE} bg-amber-500/10 light:bg-amber-50 border-amber-500/40 light:border-amber-400 text-amber-300 light:text-amber-800 hover:bg-amber-500/20 light:hover:bg-amber-100`;
