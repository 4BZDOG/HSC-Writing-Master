import React, { useCallback, useEffect, useState } from 'react';
import {
  fetchSharingState,
  setSharingOn,
  type SharingState,
} from '../services/studentSharingService';
import { StudentSharingQuestion } from './StudentSharingQuestion';

/**
 * The student's sharing in the profile, under "Your data" (schema §40). Until
 * the student has answered the question, the question is shown here. After that
 * it is a switch: off by default, and turning it off deletes the copies already
 * shared. A student under 15 sees the switch off and cannot turn it on.
 *
 * Nothing renders until the answers have been read. On a database without the
 * schema the read fails, so nothing is shown and nothing is shared.
 */
const StudentSharingSwitch: React.FC = () => {
  const [state, setState] = useState<SharingState | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [notNow, setNotNow] = useState(false);

  const reload = useCallback(() => {
    void fetchSharingState().then(setState);
  }, []);

  useEffect(() => {
    let live = true;
    void fetchSharingState().then((value) => {
      if (live) setState(value);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!state || !state.student) return null;

  if (state.askedAt === null) {
    if (notNow) return null;
    return (
      <div className="px-5 sm:px-8 py-4 border-t border-slate-500/20 dark:border-white/10">
        <StudentSharingQuestion onAnswered={reload} onNotNow={() => setNotNow(true)} />
      </div>
    );
  }

  const blocked = state.under15;
  const on = state.on && !blocked;

  const toggle = async () => {
    const next = !on;
    setSaving(true);
    setFailed(false);
    const saved = await setSharingOn(next);
    setSaving(false);
    if (saved) setState({ ...state, on: next });
    else setFailed(true);
  };

  return (
    <div className="px-5 sm:px-8 py-4 flex items-start justify-between gap-4 border-t border-slate-500/20 dark:border-white/10">
      <div className="min-w-0">
        <p id="student-sharing-label" className="t-label text-primary">
          Share anonymised copies of my writing
        </p>
        <p className="mt-1 text-xs leading-relaxed text-secondary">
          {blocked
            ? 'Sharing is for students aged 15 and over, so your answers are not shared.'
            : on
              ? 'On. Your marked answers, and their AI-improved versions, can be read by signed-in people using Band 6. Turning this off deletes the copies you shared.'
              : 'Off. Your answers are not shared. Turn this on to share your marked answers and their AI-improved versions.'}
        </p>
        {failed && (
          <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-400">
            That change was not saved. Try again in a moment.
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="student-sharing-label"
        disabled={saving || blocked}
        onClick={() => void toggle()}
        className="relative w-14 h-11 shrink-0 rounded-full touch-manipulation disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] focus-visible:ring-offset-2 focus-visible:ring-offset-[rgb(var(--color-bg-surface))]"
      >
        <span
          aria-hidden="true"
          className={`absolute inset-x-0 top-1/2 -translate-y-1/2 h-8 rounded-full transition-colors motion-reduce:transition-none ${
            on ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-slate-500 dark:bg-slate-600'
          }`}
        />
        <span
          aria-hidden="true"
          className={`absolute top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white transition-[left] motion-reduce:transition-none ${
            on ? 'left-7' : 'left-1'
          }`}
        />
      </button>
    </div>
  );
};

export default StudentSharingSwitch;
