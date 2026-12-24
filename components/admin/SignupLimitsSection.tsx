import React, { useEffect, useRef, useState } from 'react';
import { UserPlus } from 'lucide-react';
import type { ToastType } from '../../hooks/useToast';
import { SECTION_TITLE } from '../../utils/adminChrome';
import {
  fetchSignupSettings,
  parseDailySignupCap,
  parseSignupDomains,
  saveSignupSettings,
  type SignupSettings,
} from '../../services/signupSettingsService';

interface SignupLimitsSectionProps {
  isOpen: boolean;
  /** Goes up each time the dashboard's Refresh is pressed, to read the settings again. */
  refreshKey?: number;
  showToast: (message: string, type: ToastType) => void;
}

/**
 * Sign-up limits: whether anyone can create an account, which email domains may, and a
 * daily cap on new accounts. The database enforces them through the Supabase "Before
 * user created" hook (schema.sql §33), so this panel only changes the stored settings.
 * Hidden on a database that pre-dates §33, rather than showing settings that do nothing.
 */
const SignupLimitsSection: React.FC<SignupLimitsSectionProps> = ({
  isOpen,
  refreshKey = 0,
  showToast,
}) => {
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [saved, setSaved] = useState<SignupSettings | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [domainsText, setDomainsText] = useState('');
  const [capText, setCapText] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyToForm = (settings: SignupSettings) => {
    setSaved(settings);
    setEnabled(settings.signupsEnabled);
    setDomainsText(settings.allowedEmailDomains.join(', '));
    setCapText(settings.dailySignupCap !== null ? String(settings.dailySignupCap) : '');
  };

  const isDirtyRef = useRef(false);

  // Re-read each time the dashboard opens or is refreshed, so a change made elsewhere is what
  // the form shows. A form with unsaved edits in it keeps them, and one already on the page
  // stays there while it is re-read.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoadState((prev) => (prev === 'ready' ? prev : 'loading'));
    fetchSignupSettings().then((settings) => {
      if (cancelled) return;
      if (settings) {
        if (!isDirtyRef.current) applyToForm(settings);
        setLoadState('ready');
      } else {
        setLoadState((prev) => (prev === 'ready' ? prev : 'unavailable'));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, refreshKey]);

  const formDomains = parseSignupDomains(domainsText);
  const isDirty =
    saved !== null &&
    (enabled !== saved.signupsEnabled ||
      formDomains.join(',') !== saved.allowedEmailDomains.join(',') ||
      capText.trim() !== (saved.dailySignupCap !== null ? String(saved.dailySignupCap) : ''));
  isDirtyRef.current = isDirty;

  if (loadState === 'unavailable') return null;

  const handleSave = async () => {
    if (isSaving || !isDirty) return;
    const cap = parseDailySignupCap(capText);
    if (cap.error) {
      setError(cap.error);
      showToast(cap.error, 'error');
      return;
    }
    setError(null);
    setIsSaving(true);
    try {
      const next = await saveSignupSettings({
        signupsEnabled: enabled,
        allowedEmailDomains: formDomains,
        dailySignupCap: cap.value,
      });
      applyToForm(next);
      showToast('Sign-up limits saved. They apply to the next sign-up.', 'success');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not save the sign-up limits.';
      setError(message);
      showToast(message, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const inputClass =
    'min-h-11 sm:min-h-9 px-3 py-1.5 text-base sm:text-sm rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-white border border-edge text-primary light:text-slate-900 outline-none focus:border-[rgb(var(--color-accent))]/60 disabled:opacity-50';

  return (
    <section>
      <h3 className={`${SECTION_TITLE} mb-3 flex items-center gap-2`}>
        <UserPlus className="w-3.5 h-3.5" /> Sign-up limits
      </h3>
      <p className="text-xs text-muted light:text-slate-600 mb-3">
        Who can create an account. Each new account is a student with a daily AI allowance, so these
        are enforced on the server, not only in the sign-up form. They apply only once the Supabase{' '}
        <strong>Before user created</strong> hook is on (Authentication, Hooks,{' '}
        <code>public.hook_before_user_created</code>). Until it is, saving changes nothing.
      </p>

      {loadState === 'loading' ? (
        <p className="text-xs text-muted light:text-slate-600">Loading sign-up limits…</p>
      ) : (
        <div className="flex flex-col gap-3">
          <label className="flex items-center gap-2 min-h-11 sm:min-h-0 w-fit text-sm text-[rgb(var(--color-text-secondary))] light:text-slate-700">
            <input
              type="checkbox"
              checked={enabled}
              disabled={isSaving}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 accent-[rgb(var(--color-accent))]"
            />
            Allow new sign-ups
          </label>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem] sm:gap-x-6">
            <label className="flex flex-col gap-1">
              <span className="t-label text-muted light:text-slate-600">Allowed email domains</span>
              <input
                type="text"
                value={domainsText}
                disabled={isSaving}
                placeholder="education.nsw.gov.au, det.nsw.edu.au"
                aria-label="Allowed email domains"
                onChange={(e) => setDomainsText(e.target.value)}
                className={inputClass}
              />
              <span className="text-xs text-muted light:text-slate-600">
                Comma-separated. Blank allows any domain. Sub-domains of a listed domain are
                included.
              </span>
            </label>

            <label className="flex flex-col gap-1">
              <span className="t-label text-muted light:text-slate-600">
                Max new accounts per day
              </span>
              <input
                type="number"
                min={0}
                value={capText}
                disabled={isSaving}
                placeholder="No limit"
                aria-label="Max new accounts per day"
                onChange={(e) => setCapText(e.target.value)}
                className={`${inputClass} w-full font-mono`}
              />
              <span className="text-xs text-muted light:text-slate-600">
                Counted in UTC. Blank means no limit. Zero closes sign-ups for the day.
              </span>
            </label>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-400 light:text-red-700">
              {error}
            </p>
          )}

          <div>
            <button
              type="button"
              onClick={handleSave}
              // Never `disabled`: that would drop keyboard focus as soon as a save starts.
              aria-disabled={isSaving || !isDirty || undefined}
              className="min-h-11 sm:min-h-9 px-4 py-1.5 text-sm font-bold rounded-lg bg-[rgb(var(--color-accent))]/15 text-[rgb(var(--color-accent))] light:text-[rgb(var(--color-accent-dark))] border border-[rgb(var(--color-accent))]/30 hover:bg-[rgb(var(--color-accent))]/25 transition-all aria-disabled:opacity-50 aria-disabled:cursor-not-allowed"
            >
              {isSaving ? 'Saving…' : 'Save sign-up limits'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

export default SignupLimitsSection;
