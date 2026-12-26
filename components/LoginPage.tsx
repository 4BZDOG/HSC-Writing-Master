import React, { useEffect, useRef, useState } from 'react';
import { User } from '../types';
import { authService, isDemoAuthEnabled, type SignUpAccountType } from '../services/authService';
import { isSupabaseConfigured } from '../services/supabaseConfig';
import {
  readStaffRegistration,
  setStaffRegistrationPath,
  staffRegistrationKind,
} from '../utils/registrationPath';
import {
  isSignupEnabled,
  resolveAllowedDomains,
  validateSignup,
  hasSignupErrors,
  allowedDomainMessage,
  MIN_PASSWORD_LENGTH,
  type SignupFieldErrors,
} from '../services/signupPolicy';
import { waitingGuestDraft } from '../utils/guestDraft';
import { wordCountLabel } from '../utils/wordCount';
import type { Provider } from '@supabase/auth-js';
import AuthBackdrop from './AuthBackdrop';
import AuthBrand from './AuthBrand';
import MeshOverlay from './MeshOverlay';
import {
  AlertCircle,
  BookOpen,
  GraduationCap,
  Lock,
  Mail,
  MailCheck,
  PenLine,
  School,
  User as UserIcon,
  Users,
} from 'lucide-react';
import LegalDocumentModal from './LegalDocumentModal';
import AuthField from './AuthField';
import AuthHowItWorks from './AuthHowItWorks';
import {
  AUTH_CARD,
  AUTH_PAGE,
  AUTH_PRIMARY_BUTTON,
  AUTH_SECONDARY_BUTTON,
  AUTH_TEXT_LINK,
} from '../utils/authChrome';
import BandSpinner from './BandSpinner';

interface LoginPageProps {
  onLogin: (user: User) => void;
}

// Injected from package.json by the build (vite.config.ts define); the typeof
// guard keeps environments without the define from throwing a ReferenceError.
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

/** The mock accounts, whose passwords are their usernames (services/authService). */
const DEMO_ACCOUNTS = [
  { username: 'admin', role: 'Admin' },
  { username: 'teacher', role: 'Teacher' },
  { username: 'user', role: 'Student' },
  { username: 'parent', role: 'Parent' },
] as const;

const ACCOUNT_TYPE_OPTIONS = [
  {
    value: 'student',
    icon: PenLine,
    label: 'Student',
    description: 'Practise HSC responses and get feedback on your writing.',
    action: 'Create student account',
  },
  {
    value: 'parent',
    icon: Users,
    label: 'Parent or guardian',
    description: 'Link to your child’s account to follow their progress.',
    action: 'Create parent or guardian account',
  },
  {
    value: 'teacher',
    icon: GraduationCap,
    label: 'Teacher',
    description: 'Set HSC questions, follow your classes and use sample answers in class.',
    action: 'Create teacher account',
  },
  {
    value: 'school',
    icon: School,
    label: 'School',
    description: 'Set up access for teachers and students at your school.',
    action: 'Request school setup',
  },
] as const;

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24">
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
      fill="#4285F4"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      fill="#34A853"
    />
    <path
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18A11.96 11.96 0 001 12c0 1.94.46 3.77 1.18 5.07l3.66-2.84z"
      fill="#FBBC05"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      fill="#EA4335"
    />
  </svg>
);

const MicrosoftIcon = () => (
  <svg width="18" height="18" viewBox="0 0 21 21">
    <rect x="1" y="1" width="9" height="9" fill="#F25022" />
    <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
    <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
    <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
  </svg>
);

const GitHubIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
  </svg>
);

const ALL_OAUTH_PROVIDERS: { id: Provider; label: string; icon: React.FC }[] = [
  { id: 'google', label: 'Google', icon: GoogleIcon },
  { id: 'azure', label: 'Microsoft', icon: MicrosoftIcon },
  { id: 'github', label: 'GitHub', icon: GitHubIcon },
];

/**
 * Which SSO buttons this deployment shows, from `VITE_OAUTH_PROVIDERS`.
 *
 * A provider button is only useful if the provider is ENABLED in the Supabase
 * dashboard — and none of them is, on a new project. Rendering all three
 * unconditionally meant a fresh deployment showed three buttons that each
 * failed with Supabase's raw "Unsupported provider" once the user had already
 * been redirected. A NSW DoE school in particular wants Microsoft alone: Google
 * and GitHub are not just unused there, they are a support ticket each.
 *
 * Unset keeps the previous behaviour (all three) so no working deployment
 * loses a login method on upgrade. Set it to the providers actually enabled —
 * `VITE_OAUTH_PROVIDERS=azure` — or to `none` to hide the section entirely and
 * run on email/password alone. Unknown names are ignored rather than rendered
 * as a button that cannot work.
 */
export const resolveOAuthProviders = (
  raw: string | undefined
): { id: Provider; label: string; icon: React.FC }[] => {
  const configured = raw?.trim();
  if (configured === undefined || configured === '') return ALL_OAUTH_PROVIDERS;
  if (configured.toLowerCase() === 'none') return [];
  const wanted = configured
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  // Ordered by the wanted list, not the catalogue, so a deployment controls
  // which provider reads as the primary one.
  return wanted
    .map((name) => ALL_OAUTH_PROVIDERS.find((p) => p.id === name))
    .filter((p): p is (typeof ALL_OAUTH_PROVIDERS)[number] => p !== undefined);
};

const OAUTH_PROVIDERS = resolveOAuthProviders(import.meta.env.VITE_OAUTH_PROVIDERS);

/**
 * Self-registration is offered only when there is somewhere to register: mock
 * mode has a fixed set of demo logins and no account store, so the link would
 * lead to a form that cannot succeed.
 *
 * FUNCTIONS, not module-level constants. Both read a binding imported from
 * `services/`, and doing that at module scope is the pattern behind "Cannot
 * access 'X' before initialization": if the bundler ever puts this file and
 * that service in chunks that import each other, this body runs before the
 * other chunk has initialised and the page renders blank. Deferring the read
 * to call time makes chunk placement irrelevant — the same reasoning, and the
 * same fix, as `freeTierLimits()` in services/planPolicy.ts. `npm run
 * check:eager-reads` fails the build on the module-scope form.
 */
const signupAvailable = (): boolean =>
  isSupabaseConfigured && isSignupEnabled(import.meta.env.VITE_ENABLE_SIGNUP);

/**
 * The SAME list the SSO callback enforces (services/authService.ts) — one rule
 * for every way an account can appear, since restricting one route and not the
 * other restricts nothing.
 */
const signupAllowedDomains = (): string[] => resolveAllowedDomains(import.meta.env);

const LoginPage: React.FC<LoginPageProps> = ({ onLogin }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  // Which action is in flight. One flag for every action spun the Sign in button
  // while Continue as guest was the one working, so each action names itself.
  const [pending, setPending] = useState<'submit' | 'guest' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oauthLoading, setOauthLoading] = useState<Provider | null>(null);
  // A wrong email or password marks both fields, not only the banner above the
  // button, so the eye goes to the fields that need changing. Cleared on typing.
  const [credentialsRejected, setCredentialsRejected] = useState(false);
  const credentialsEdited = useRef(false);

  const handleCredentialsEdit = () => {
    credentialsEdited.current = true;
    if (credentialsRejected) {
      setCredentialsRejected(false);
      setError(null);
    }
  };

  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [accountType, setAccountType] = useState<SignUpAccountType>(
    () => readStaffRegistration() ?? 'student'
  );
  const staffPath = staffRegistrationKind(accountType);
  const [nameError, setNameError] = useState<string | undefined>();
  const registrationAction = ACCOUNT_TYPE_OPTIONS.find(
    (option) => option.value === accountType
  )?.action;
  const authBusy = pending !== null || oauthLoading !== null;
  const [fieldErrors, setFieldErrors] = useState<SignupFieldErrors>({});
  // Set once the account exists but needs its emailed link followed. The form
  // is replaced rather than kept alongside a success banner — leaving it there
  // invites a second submit, which just fails as "already registered".
  const [confirmationSentTo, setConfirmationSentTo] = useState<string | null>(null);

  // Readable BEFORE signing in — being asked to accept an agreement you had no
  // way of reading first is the thing everyone hates about consent dialogs.
  const [isLegalOpen, setIsLegalOpen] = useState(false);

  // Set when a guest came here from the response they were writing.
  const [guestDraft] = useState(() => waitingGuestDraft());

  // When the card's contents are swapped — a mode switch, or a form replaced by
  // its "check your email" panel — focus moves to the new heading, so a screen
  // reader hears what is now there instead of silence on a vanished button.
  // Not on first render: arriving on the page leaves focus where it lands.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const formChanged = useRef(false);
  useEffect(() => {
    if (!formChanged.current) return;
    headingRef.current?.focus();
  }, [mode, resetSentTo, confirmationSentTo]);

  /** Clear everything transient when moving between modes. */
  const switchMode = (next: 'signin' | 'signup' | 'reset') => {
    formChanged.current = true;
    setMode(next);
    setError(null);
    setCredentialsRejected(false);
    // Both success panels replace the form, so today their own buttons are the
    // only way out and they clear these first. Clearing here as well means a
    // future entry point cannot land someone on a stale "check your email"
    // panel for a mode they have since left.
    setResetSentTo(null);
    setConfirmationSentTo(null);
    setFieldErrors({});
    setPassword('');
    setConfirmPassword('');
    setNameError(undefined);
  };

  const handleResetRequest = async () => {
    setError(null);
    const email = username.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldErrors({ email: 'Enter the email address on the account.' });
      return;
    }
    setFieldErrors({});
    setPending('submit');
    try {
      await authService.requestPasswordReset(email);
      // Shown whether or not an account exists — see requestPasswordReset. The
      // wording is careful for that reason: it must not become a way to find
      // out who has an account here.
      formChanged.current = true;
      setResetSentTo(email);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'The reset email was not sent. Check your connection and try again.'
      );
    } finally {
      setPending(null);
    }
  };

  const handleSignup = async () => {
    setError(null);
    const errors = validateSignup({
      email: username,
      password,
      confirmPassword,
      allowedDomains: signupAllowedDomains(),
    });
    setFieldErrors(errors);
    const missingName = Boolean(staffPath && !displayName.trim());
    setNameError(missingName ? 'Enter your full name.' : undefined);
    if (hasSignupErrors(errors) || missingName) return;

    setStaffRegistrationPath(staffPath);
    setPending('submit');
    try {
      const result = await authService.signUp(username.trim(), password, displayName, accountType);
      if (result.status === 'confirmation-required') {
        formChanged.current = true;
        setConfirmationSentTo(result.email);
        return;
      }
      onLogin(result.user);
    } catch (err) {
      // authService.signUp already restates Supabase's wording for a school
      // audience, so show it rather than flattening it to something generic.
      setError(
        err instanceof Error
          ? err.message
          : 'The account was not created. Check your connection and try again.'
      );
    } finally {
      setPending(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    if (mode === 'signup') {
      await handleSignup();
      return;
    }
    if (mode === 'reset') {
      await handleResetRequest();
      return;
    }
    setError(null);
    setCredentialsRejected(false);

    const trimmedUsername = username.trim();

    // Said under the field that is empty, the same way sign-up does it, rather
    // than as one "required fields missing" banner that leaves the reader to
    // work out which.
    const errors: SignupFieldErrors = {};
    if (!trimmedUsername) {
      errors.email = isSupabaseConfigured ? 'Enter your email address.' : 'Enter your username.';
    }
    // Emptiness is judged on the trimmed value, but the password itself is
    // sent exactly as typed. Sign-up stores it untrimmed, so trimming here
    // locked out anyone whose password began or ended with a space.
    if (!password.trim()) errors.password = 'Enter your password.';
    setFieldErrors(errors);
    if (hasSignupErrors(errors)) return;

    credentialsEdited.current = false;
    setStaffRegistrationPath(staffPath);
    setPending('submit');
    try {
      const user = await authService.login(trimmedUsername, password);
      onLogin(user);
    } catch (err) {
      // Only a genuine credential rejection is restated here. Everything else
      // — demo auth switched off, offline, rate-limited, an unconfirmed
      // account — arrives already worded by authService with its own remedy,
      // and flattening it into "bad password" sends the reader the wrong way.
      const message = err instanceof Error ? err.message : '';
      const rejected = !message || /invalid username or password/i.test(message);
      if (rejected && credentialsEdited.current) return;
      setCredentialsRejected(rejected);
      setError(
        rejected
          ? isSupabaseConfigured
            ? 'That email and password do not match an account. Check both and try again.'
            : 'That username and password do not match an account. Check both and try again.'
          : message
      );
    } finally {
      setPending(null);
    }
  };

  const handleGuestLogin = async () => {
    setError(null);
    setPending('guest');
    try {
      const user = await authService.loginAsGuest();
      onLogin(user);
    } catch {
      setError('Could not start a guest session. Try again in a moment.');
    } finally {
      setPending(null);
    }
  };

  // The provider buttons create the account as the picker says, so on the sign-up
  // form their heading names that choice.
  const oauthHeading =
    mode !== 'signup'
      ? 'or continue with'
      : accountType === 'parent'
        ? 'Sign up as a parent or guardian with'
        : staffPath === 'teacher'
          ? 'Sign up as a teacher with'
          : staffPath === 'school'
            ? 'Start school setup with'
            : 'Sign up with';

  const handleOAuthLogin = async (provider: Provider) => {
    setError(null);
    setOauthLoading(provider);
    try {
      setStaffRegistrationPath(staffPath);
      await authService.loginWithOAuth(
        provider,
        mode === 'signup' ? accountType : (staffPath ?? undefined)
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Sign-in with that provider did not start. Try again, or use your email and password.'
      );
      setOauthLoading(null);
    }
  };

  /** A labelled rule between the ways to get in. */
  const divider = (label: string) => (
    <div className="flex items-center gap-4">
      <div className="flex-1 h-px bg-white/10 light:bg-slate-300" />
      <span className="t-label text-slate-400 light:text-slate-600">{label}</span>
      <div className="flex-1 h-px bg-white/10 light:bg-slate-300" />
    </div>
  );

  const providerButtons = isSupabaseConfigured && OAUTH_PROVIDERS.length > 0 && (
    <div className={`space-y-4 ${mode === 'signup' ? '' : 'mt-7'}`}>
      {divider(oauthHeading)}
      {/* Equal columns for however many providers this deployment offers, so three never
          leave one on a row of its own. The rule above says what they do, so each shows
          only its name. A phone stacks the logo over it. */}
      <div className="grid grid-flow-col auto-cols-fr gap-3">
        {OAUTH_PROVIDERS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => handleOAuthLogin(id)}
            disabled={pending !== null || oauthLoading !== null}
            aria-busy={oauthLoading === id || undefined}
            className={`${AUTH_SECONDARY_BUTTON} min-w-0 !gap-2 max-sm:flex-col max-sm:text-xs sm:!py-3.5`}
          >
            {oauthLoading === id ? <BandSpinner size="sm" /> : <Icon />}
            <span>
              <span className="sr-only">Continue with </span>
              {label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );

  // A `main` landmark, as the signed-in workspace has. Without one, a screen
  // reader user cannot jump to the sign-in form by landmark, and axe reports
  // the page as having no main region.
  return (
    <main className={AUTH_PAGE}>
      <AuthBackdrop />

      {/* From 1024px this is two columns: the brand, and how it works, on the
          left; the card on the right. Below that it is one column in the order
          brand, card, walkthrough, so the form is the first thing a phone shows. */}
      <div
        className={`relative z-10 my-auto w-full max-w-6xl grid grid-cols-1 gap-8 sm:gap-10 lg:gap-x-16 lg:items-center ${mode === 'signup' ? 'lg:grid-cols-[minmax(0,1fr)_520px]' : 'lg:grid-cols-[minmax(0,1fr)_420px]'}`}
      >
        <AuthBrand
          align="split"
          headline="Write an HSC answer. See the band it earns, and how to lift it."
          tagline="Practise on real HSC papers and questions calibrated against them, and see each response marked against the NESA band descriptors."
          className="lg:col-start-1 lg:row-start-1 lg:self-end"
        />

        {/* Main Login Card */}
        <div
          className={`w-full mx-auto lg:mx-0 relative z-10 animate-fade-in-up lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center ${mode === 'signup' ? 'max-w-[520px]' : 'max-w-[420px]'}`}
          style={{ animationDelay: '200ms' }}
        >
          <div className={AUTH_CARD}>
            <MeshOverlay opacity="opacity-[0.04] light:opacity-[0.06]" />

            {/* 24px a side below `sm`. At 40px the padding alone took 80px of a
                360px screen from the fields. */}
            <div className="p-6 sm:p-10 relative z-10">
              {resetSentTo ? (
                /* Deliberately does NOT say whether an account exists — see
                 authService.requestPasswordReset. "No account with that email"
                 turns this form into a way to discover who has one, and here
                 that is a roster of students. */
                <div className="space-y-5 animate-fade-in" data-testid="reset-sent">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border-2 border-emerald-500/30 flex items-center justify-center">
                    <MailCheck className="w-7 h-7 text-emerald-400 light:text-emerald-600" />
                  </div>
                  <h2
                    ref={headingRef}
                    tabIndex={-1}
                    className="text-xl font-bold text-white light:text-slate-900 outline-none"
                  >
                    Check your email
                  </h2>
                  <p className="text-sm text-slate-400 light:text-slate-600 leading-relaxed">
                    If an account exists for{' '}
                    <span className="font-bold text-slate-200 light:text-slate-800">
                      {resetSentTo}
                    </span>
                    , a link to set a new password is on its way. It expires shortly and can only be
                    used once.
                  </p>
                  <p className="text-xs text-slate-500 light:text-slate-600 leading-relaxed">
                    Nothing arrived? Check the junk folder, and confirm you typed the address you
                    signed up with. School mail filters are often the culprit — an administrator can
                    reset the password directly if the link never lands.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setResetSentTo(null);
                      switchMode('signin');
                    }}
                    className={AUTH_PRIMARY_BUTTON}
                  >
                    Back to sign in
                  </button>
                </div>
              ) : confirmationSentTo ? (
                /* The account exists but is inert until the emailed link is
                 followed. Say exactly that — "check your email" without
                 saying why leaves people retrying the form. */
                <div className="space-y-5 animate-fade-in" data-testid="signup-confirmation">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border-2 border-emerald-500/30 flex items-center justify-center">
                    <MailCheck className="w-7 h-7 text-emerald-400 light:text-emerald-600" />
                  </div>
                  <h2
                    ref={headingRef}
                    tabIndex={-1}
                    className="text-xl font-bold text-white light:text-slate-900 outline-none"
                  >
                    Confirm your email
                  </h2>
                  <p className="text-sm text-slate-400 light:text-slate-600 leading-relaxed">
                    We sent a confirmation link to{' '}
                    <span className="font-bold text-slate-200 light:text-slate-800">
                      {confirmationSentTo}
                    </span>
                    .{' '}
                    {staffPath
                      ? 'Follow the link to confirm your account and continue your registration.'
                      : 'Follow the link to confirm your account and sign in.'}
                  </p>
                  <p className="text-xs text-slate-500 light:text-slate-600 leading-relaxed">
                    Nothing arrived? Check the junk folder. School mail filters are often the
                    culprit — an administrator can confirm the account manually in Supabase if it
                    never lands.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmationSentTo(null);
                      switchMode('signin');
                    }}
                    className={AUTH_PRIMARY_BUTTON}
                  >
                    Back to sign in
                  </button>
                </div>
              ) : (
                <>
                  {guestDraft && (
                    <p
                      data-testid="guest-draft-waiting"
                      className="mb-6 flex items-start gap-3 rounded-xl border border-indigo-400/30 bg-indigo-500/10 px-4 py-3 text-sm leading-relaxed text-slate-200 light:border-indigo-200 light:bg-indigo-50 light:text-slate-800"
                    >
                      <PenLine
                        className="mt-1 w-4 h-4 shrink-0 text-indigo-300 light:text-indigo-700"
                        aria-hidden="true"
                      />
                      <span>
                        Your guest response ({wordCountLabel(guestDraft.text)}) is kept. Once you
                        sign in here, you can add it to your account.
                      </span>
                    </p>
                  )}
                  {/* Every mode has a heading, and switching modes moves focus
                    to it. Swapping the form's fields under someone's cursor
                    used to be silent to a screen reader: "Create one" was
                    pressed and nothing said a different form was now there.
                    Sign-in's heading is visually hidden — the card is plainly
                    a sign-in card and a title would only repeat the button. */}
                  <div className={mode === 'signin' && !staffPath ? 'sr-only' : 'space-y-2 mb-7'}>
                    <h2
                      ref={headingRef}
                      tabIndex={-1}
                      className="text-lg font-bold text-white light:text-slate-900 outline-none"
                    >
                      {mode === 'signup'
                        ? 'Create your Band 6 account'
                        : mode === 'reset'
                          ? 'Reset your password'
                          : staffPath
                            ? `Sign in to continue ${staffPath === 'teacher' ? 'teacher registration' : 'school setup'}`
                            : 'Sign in'}
                    </h2>
                    {mode === 'signup' && (
                      <p className="text-sm text-slate-400 light:text-slate-600">
                        Already have an account?{' '}
                        <button
                          type="button"
                          disabled={authBusy}
                          className={AUTH_TEXT_LINK}
                          onClick={() => switchMode('signin')}
                        >
                          Sign in
                        </button>
                      </p>
                    )}
                    {mode === 'reset' && (
                      <p className="text-xs text-slate-400 light:text-slate-600 leading-relaxed">
                        Enter the email address on your account and we will send you a link to set a
                        new password.
                      </p>
                    )}
                  </div>

                  <form
                    onSubmit={handleSubmit}
                    className={mode === 'signup' ? 'space-y-5' : 'space-y-7'}
                  >
                    {mode === 'signup' && (
                      <fieldset className="space-y-2" disabled={authBusy}>
                        <legend className="t-label block text-slate-400 light:text-slate-600 ml-1 mb-2">
                          How will you use Band 6?
                        </legend>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {ACCOUNT_TYPE_OPTIONS.map((option) => {
                            const checked = accountType === option.value;
                            return (
                              <label
                                key={option.value}
                                className={`flex cursor-pointer items-start gap-3 rounded-2xl border-2 p-3.5 transition-colors focus-within:ring-2 focus-within:ring-indigo-400 ${
                                  checked
                                    ? 'border-indigo-400 bg-white/10 light:border-indigo-500 light:bg-indigo-50'
                                    : 'border-white/10 bg-white/5 hover:bg-white/10 light:border-slate-300 light:bg-surface-inset light:hover:bg-surface-light'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="accountType"
                                  value={option.value}
                                  checked={checked}
                                  onChange={() => {
                                    setAccountType(option.value);
                                    setNameError(undefined);
                                    setError(null);
                                  }}
                                  className="sr-only"
                                />
                                <span
                                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-tile transition-colors ${
                                    checked
                                      ? 'bg-indigo-600 text-white'
                                      : 'bg-white/10 text-slate-300 light:bg-white light:text-slate-600'
                                  }`}
                                >
                                  <option.icon className="w-4 h-4" aria-hidden="true" />
                                </span>
                                <span className="min-w-0">
                                  <span className="block text-sm font-bold text-white light:text-slate-900">
                                    {option.label}
                                  </span>
                                  <span className="mt-0.5 block text-xs leading-relaxed text-slate-400 light:text-slate-600">
                                    {option.description}
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    )}

                    {mode === 'signup' && providerButtons}
                    {mode === 'signup' && providerButtons && (
                      <div className="pt-1">{divider('or use email and password')}</div>
                    )}
                    <div
                      className={
                        mode === 'signup'
                          ? 'grid grid-cols-1 gap-x-3 gap-y-4 sm:grid-cols-2'
                          : 'space-y-7'
                      }
                    >
                      {mode === 'signup' && (
                        <AuthField
                          id="displayName"
                          label={staffPath ? 'Full name' : 'Full name (optional)'}
                          value={displayName}
                          onChange={(e) => {
                            setDisplayName(e.target.value);
                            setNameError(undefined);
                          }}
                          type="text"
                          error={nameError}
                          maxLength={120}
                          hint={staffPath ? undefined : 'Shown in the app. You can leave it blank.'}
                          icon={UserIcon}
                          autoComplete="name"
                        />
                      )}

                      <AuthField
                        id="username"
                        label={
                          isSupabaseConfigured
                            ? staffPath
                              ? 'School or work email'
                              : 'Email'
                            : 'Username'
                        }
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value);
                          setFieldErrors((prev) => ({ ...prev, email: undefined }));
                          handleCredentialsEdit();
                        }}
                        type={isSupabaseConfigured ? 'email' : 'text'}
                        icon={isSupabaseConfigured ? Mail : UserIcon}
                        autoFocus={mode === 'signin' && !staffPath}
                        autoComplete={isSupabaseConfigured ? 'email' : 'username'}
                        error={fieldErrors.email}
                        invalid={credentialsRejected}
                        hint={
                          mode === 'signup' && signupAllowedDomains().length > 0
                            ? allowedDomainMessage(signupAllowedDomains())
                            : undefined
                        }
                      />

                      {/* Kept mounted in reset mode, only hidden, so a password
                      manager's association with the form survives the switch. */}
                      <div className={mode === 'reset' ? 'hidden' : undefined}>
                        <AuthField
                          id="password"
                          label="Password"
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setFieldErrors((prev) => ({ ...prev, password: undefined }));
                            handleCredentialsEdit();
                          }}
                          type="password"
                          icon={Lock}
                          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                          error={fieldErrors.password}
                          invalid={credentialsRejected}
                          hint={
                            mode === 'signup'
                              ? `At least ${MIN_PASSWORD_LENGTH} characters.`
                              : undefined
                          }
                          revealable
                        />
                      </div>

                      {mode === 'signup' && (
                        <AuthField
                          id="confirmPassword"
                          label="Confirm password"
                          value={confirmPassword}
                          onChange={(e) => {
                            setConfirmPassword(e.target.value);
                            setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                          }}
                          type="password"
                          icon={Lock}
                          autoComplete="new-password"
                          error={fieldErrors.confirmPassword}
                          revealable
                        />
                      )}
                    </div>

                    {mode === 'signup' && staffPath && (
                      <p className="text-sm text-slate-400 light:text-slate-600">
                        {staffPath === 'teacher'
                          ? 'After signing in, send a request so we can verify your teaching access.'
                          : 'After signing in, tell us which school you represent so we can verify your request.'}
                      </p>
                    )}

                    {error && (
                      // A sentence, so medium weight rather than bold (DesignSpec §4):
                      // the wording carries the message.
                      <div
                        role="alert"
                        className="flex items-start gap-2 text-red-400 light:text-red-600 text-sm font-medium py-1 px-1 animate-fade-in"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />{' '}
                        {error}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={pending !== null || oauthLoading !== null}
                      aria-busy={pending === 'submit' || undefined}
                      className={AUTH_PRIMARY_BUTTON}
                    >
                      {/* A spinner alone left the button with no name while it
                          worked, so the words it is working on show beside it. */}
                      {pending === 'submit' ? (
                        <>
                          <BandSpinner size="sm" tone="current" />
                          {mode === 'signup'
                            ? 'Creating account…'
                            : mode === 'reset'
                              ? 'Sending reset link…'
                              : 'Signing in…'}
                        </>
                      ) : (
                        <>
                          {mode === 'signup'
                            ? registrationAction
                            : mode === 'reset'
                              ? 'Send reset link'
                              : 'Sign in'}
                        </>
                      )}
                    </button>

                    {mode === 'reset' ? (
                      <p className="text-center text-xs text-slate-400 light:text-slate-600">
                        Remembered it?{' '}
                        <button
                          type="button"
                          onClick={() => switchMode('signin')}
                          className={AUTH_TEXT_LINK}
                        >
                          Back to sign in
                        </button>
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {/* Password sign-in only. There is nothing to reset on a mock
                        deployment, and an SSO account's password lives with the
                        identity provider, not here. */}
                        {mode === 'signin' && isSupabaseConfigured && (
                          <p className="text-center text-xs text-slate-400 light:text-slate-600">
                            <button
                              type="button"
                              onClick={() => switchMode('reset')}
                              className={AUTH_TEXT_LINK}
                            >
                              Forgot your password?
                            </button>
                          </p>
                        )}
                        {mode === 'signin' && signupAvailable() && (
                          <p className="text-center text-xs text-slate-400 light:text-slate-600">
                            Don’t have an account?{' '}
                            <button
                              type="button"
                              disabled={authBusy}
                              onClick={() => switchMode('signup')}
                              className={AUTH_TEXT_LINK}
                            >
                              Create one
                            </button>
                          </p>
                        )}
                      </div>
                    )}
                  </form>
                </>
              )}

              {mode === 'signin' && !confirmationSentTo && providerButtons}

              {!isSupabaseConfigured && (
                <p className="mt-7 text-center text-sm text-slate-400 light:text-slate-600">
                  <a href="https://hsc-writing-master.vercel.app/" className={AUTH_TEXT_LINK}>
                    Create an account on the hosted site
                  </a>
                </p>
              )}

              <div className="mt-7 space-y-2.5">
                {/* Its own busy state: the spinner and words say this button is
                    the one working, and the Sign in button is left as it was. The
                    caption says what a guest gets, since "guest" alone does not. */}
                <button
                  type="button"
                  onClick={handleGuestLogin}
                  disabled={pending !== null || oauthLoading !== null}
                  aria-busy={pending === 'guest' || undefined}
                  aria-describedby="guest-caption"
                  className={AUTH_SECONDARY_BUTTON}
                >
                  {pending === 'guest' ? (
                    <BandSpinner size="sm" />
                  ) : (
                    <BookOpen className="w-4 h-4" aria-hidden="true" />
                  )}
                  {pending === 'guest' ? 'Opening guest session…' : 'Try it as a guest'}
                </button>
                <p
                  id="guest-caption"
                  className="text-center text-xs leading-relaxed text-slate-400 light:text-slate-600 px-2"
                >
                  No account needed. Your work stays in this browser, not on our servers.
                </p>
              </div>
            </div>
          </div>

          {/* The one place the legal documents are linked from this card. The
              footer strip that used to repeat the link is gone. */}
          <p className="mt-5 text-center text-xs leading-relaxed text-slate-400 light:text-slate-600 px-4">
            Signing in means you accept our{' '}
            <button type="button" onClick={() => setIsLegalOpen(true)} className={AUTH_TEXT_LINK}>
              Terms &amp; Privacy
            </button>
            . <span className="font-mono">v{APP_VERSION}</span>
          </p>
          <p className="mt-1 text-center text-xs leading-relaxed text-slate-400 light:text-slate-600 px-4">
            Independent of NESA. Marks are practice feedback, not official results.
          </p>

          <LegalDocumentModal isOpen={isLegalOpen} onClose={() => setIsLegalOpen(false)} />

          {/* Identity Hint Section — only when the local demo accounts actually
            work (dev builds, or VITE_ENABLE_DEMO_AUTH=true). In Supabase mode
            logins are real email accounts and these hints would mislead.
            Each chip fills the form rather than only naming an account: the
            password was never shown anywhere, so the hint used to be half of
            what someone needed to get in. */}
          {!isSupabaseConfigured && isDemoAuthEnabled() && mode === 'signin' && (
            <div className="mt-10 text-center animate-fade-in" style={{ animationDelay: '500ms' }}>
              <p className="t-label text-slate-400 light:text-slate-600 mb-1">Demo accounts</p>
              <p className="text-xs text-slate-400 light:text-slate-600 mb-4">
                The password is the same as the username. Choose one to fill the form.
              </p>
              <div className="flex justify-center gap-3 sm:gap-6">
                {DEMO_ACCOUNTS.map(({ username: demo, role }) => (
                  <button
                    key={demo}
                    type="button"
                    onClick={() => {
                      setUsername(demo);
                      setPassword(demo);
                      handleCredentialsEdit();
                      setFieldErrors({});
                      setError(null);
                    }}
                    aria-label={`Fill in the ${role.toLowerCase()} demo account`}
                    className="group flex flex-col items-center rounded-xl px-2 py-1.5 hover:bg-white/5 light:hover:bg-slate-900/5 transition-colors"
                  >
                    <span className="text-white light:text-slate-800 text-xs font-mono font-bold tracking-tight px-3 py-1 rounded-lg bg-white/5 light:bg-slate-200 border border-white/10 light:border-slate-300 group-hover:border-indigo-400/60 transition-colors">
                      {demo}
                    </span>
                    <span className="t-label text-slate-400 light:text-slate-600 mt-2">{role}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <AuthHowItWorks className="lg:col-start-1 lg:row-start-2 lg:self-start" />
      </div>
    </main>
  );
};

export default LoginPage;
