import React, { useEffect, useState } from 'react';
import { fetchSharingOn, setSharingOn } from '../services/studentSharingService';

/**
 * The student's switch for sharing anonymised copies of their writing (schema
 * §40). It sits in the profile under "Your data". Sharing is on by default, so
 * the switch says so, and turning it off removes the copies already shared.
 *
 * Nothing renders until the current value has been read. On a database
 * without the schema the read fails, so the switch stays hidden and nothing is
 * shared.
 */
const StudentSharingSwitch: React.FC = () => {
  const [on, setOn] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void fetchSharingOn().then((value) => {
      if (live) setOn(value);
    });
    return () => {
      live = false;
    };
  }, []);

  if (on === null) return null;

  const toggle = async () => {
    const next = !on;
    setSaving(true);
    setFailed(false);
    const saved = await setSharingOn(next);
    setSaving(false);
    if (saved) setOn(next);
    else setFailed(true);
  };

  return (
    <div className="px-5 sm:px-8 py-4 flex items-start justify-between gap-4 border-t border-slate-500/20 dark:border-white/10">
      <div className="min-w-0">
        <p id="student-sharing-label" className="t-label text-primary">
          Share anonymised copies of my writing
        </p>
        <p className="mt-1 text-xs leading-relaxed text-secondary">
          Sharing is on by default. Copies of your marked responses, and of their AI-improved
          versions, can be shown as sample answers to people using the app. We remove your name,
          school, email address, phone number and links. Turning this off removes the copies you
          shared.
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
        disabled={saving}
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
