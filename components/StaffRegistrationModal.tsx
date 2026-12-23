import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  BadgeCheck,
  Clock,
  GraduationCap,
  Loader2,
  School,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import type { ToastType } from '../hooks/useToast';
import {
  fetchStaffRegistration,
  requestStaffRegistration,
  type StaffRegistrationRequest,
} from '../services/staffRegistrationService';
import type { User } from '../types';
import type { StaffRegistrationKind } from '../utils/registrationPath';
import { canModerate } from '../utils/permissions';
import {
  CREATOR_ALERT,
  CREATOR_BACKDROP,
  CREATOR_BODY,
  CREATOR_CLOSE,
  CREATOR_FIELD_LABEL,
  CREATOR_FOOTER,
  CREATOR_HEADER,
  CREATOR_ICON_TILE,
  CREATOR_INPUT,
  CREATOR_PRIMARY_BUTTON,
  CREATOR_SECONDARY_BUTTON,
  CREATOR_SHELL,
  CREATOR_TITLE,
  creatorChoice,
} from '../utils/creatorChrome';
import SchoolLicencePanel, { hasSchoolRoute } from './SchoolLicencePanel';

interface StaffRegistrationModalProps {
  user: User & { accountId: string };
  kind: StaffRegistrationKind;
  onClose: () => void;
  onRefreshAccess: () => Promise<void>;
  onOpenTeacherHub: () => void;
  showToast: (message: string, type: ToastType) => void;
}

const INTENTS = [
  { value: 'new', label: 'Set up my school', detail: 'It is not on HSC Writing Master yet.' },
  { value: 'join', label: 'Join an existing school', detail: 'Colleagues already use it.' },
] as const;

/** Where a request stands: what it is, in a tile and a heading, then what happens next. */
const RequestStatus = ({
  icon: Icon,
  tone,
  title,
  children,
}: {
  icon: LucideIcon;
  tone: string;
  title: string;
  children?: ReactNode;
}) => (
  <div className="flex items-start gap-4">
    <span
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-tile border ${tone}`}
    >
      <Icon className="w-5 h-5" aria-hidden="true" />
    </span>
    <div className="min-w-0 flex-1 space-y-1.5 leading-relaxed">
      <p role="status" className="text-base font-semibold text-[rgb(var(--color-text-primary))]">
        {title}
      </p>
      {children}
    </div>
  </div>
);

const WAITING =
  'border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300';
const APPROVED =
  'border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300';

const StaffRegistrationModal = ({
  user,
  kind,
  onClose,
  onRefreshAccess,
  onOpenTeacherHub,
  showToast,
}: StaffRegistrationModalProps) => {
  const [request, setRequest] = useState<StaffRegistrationRequest | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [contactName, setContactName] = useState(user.displayName);
  const [schoolName, setSchoolName] = useState('');
  const [locality, setLocality] = useState('');
  const [role, setRole] = useState('');
  const [intent, setIntent] = useState<'new' | 'join'>('new');
  const school = kind === 'school';
  const isStaff = canModerate(user.role);
  const isParent = user.role === 'parent';
  const approved = request?.status === 'approved' || (!school && !request && loaded && isStaff);
  const approvedAccessReady = isStaff && (!school || Boolean(user.schoolId));
  const showForm = loaded && !approved && request?.status !== 'pending' && !isParent;
  const Icon = school ? School : GraduationCap;
  const formId = useId();

  useEscapeKey(!working, onClose);
  useScrollLock(true);
  const dialogRef = useFocusTrap<HTMLDivElement>(true);

  useEffect(() => {
    let active = true;
    setError('');
    void fetchStaffRegistration(user.accountId, kind).then(
      (result) => {
        if (active) {
          setRequest(result);
          setLoaded(true);
        }
      },
      (failure: Error) => {
        if (active) setError(failure.message);
      }
    );
    return () => {
      active = false;
    };
  }, [user.accountId, kind, loadAttempt]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (working) return;
    if (!contactName.trim() || (school && !(schoolName.trim() && locality.trim() && role.trim()))) {
      setError('Complete the required fields before sending your request.');
      return;
    }
    setWorking(true);
    setError('');
    try {
      setRequest(
        await requestStaffRegistration(
          kind,
          contactName,
          school ? { name: schoolName, locality, role, intent } : undefined
        )
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not send your request.');
    } finally {
      setWorking(false);
    }
  };

  const refreshAccess = async () => {
    setWorking(true);
    setError('');
    try {
      await onRefreshAccess();
    } catch {
      setError('Could not refresh your access. Try again or sign out and sign back in.');
    } finally {
      setWorking(false);
    }
  };

  const checkAgain = () => {
    setLoaded(false);
    setLoadAttempt((n) => n + 1);
  };

  // The one thing to do next, for the state the request is in. It always sits in the
  // dialog's foot, where every other dialog keeps it.
  const primary = !loaded ? (
    error && (
      <button type="button" className={CREATOR_PRIMARY_BUTTON} onClick={checkAgain}>
        Try again
      </button>
    )
  ) : request?.status === 'pending' ? (
    <button type="button" className={CREATOR_PRIMARY_BUTTON} onClick={checkAgain}>
      Check status
    </button>
  ) : approved && !approvedAccessReady ? (
    <button
      type="button"
      className={CREATOR_PRIMARY_BUTTON}
      disabled={working}
      onClick={() => void refreshAccess()}
    >
      {working ? 'Refreshing…' : 'Refresh access'}
    </button>
  ) : approved && !school ? (
    <button type="button" className={CREATOR_PRIMARY_BUTTON} onClick={onOpenTeacherHub}>
      Open Teacher Hub
    </button>
  ) : showForm ? (
    <button type="submit" form={formId} className={CREATOR_PRIMARY_BUTTON} disabled={working}>
      {working && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
      {working ? 'Sending request…' : school ? 'Request school setup' : 'Request teacher access'}
    </button>
  ) : null;

  return createPortal(
    <div className={CREATOR_BACKDROP}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-registration-title"
        className={`${CREATOR_SHELL} max-w-xl`}
      >
        <header className={CREATOR_HEADER}>
          <div className={CREATOR_ICON_TILE}>
            <Icon className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="staff-registration-title" className={CREATOR_TITLE}>
              {school ? 'School setup' : 'Teacher access'}
            </h2>
            {showForm && (
              <p className="mt-2 text-sm text-[rgb(var(--color-text-secondary))]">
                {school
                  ? 'We verify your details before setting up access.'
                  : 'We verify you through your account’s confirmed email.'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={working}
            aria-label="Close"
            className={CREATOR_CLOSE}
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>
        <div
          className={`${CREATOR_BODY} space-y-5 text-sm text-[rgb(var(--color-text-secondary))]`}
        >
          {error && (
            <p role="alert" className={CREATOR_ALERT}>
              <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
          {!loaded && !error && (
            <p role="status" className="flex items-center gap-2.5">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              Checking your registration…
            </p>
          )}
          {loaded && request?.status === 'pending' && (
            <RequestStatus
              icon={Clock}
              tone={WAITING}
              title={
                school ? 'School setup requested' : 'Your teacher access request is under review'
              }
            >
              <p>
                {school && request.school_name ? `For ${request.school_name}. ` : ''}Sent{' '}
                {new Date(request.requested_at).toLocaleDateString('en-AU', { dateStyle: 'long' })}.
              </p>
              <p>
                We verify your details before granting access. You can come back to this from
                Settings in your profile.
              </p>
            </RequestStatus>
          )}
          {approved && (
            <>
              <RequestStatus
                icon={BadgeCheck}
                tone={APPROVED}
                title={school ? 'Your school setup is approved' : 'You have teacher access'}
              >
                {!approvedAccessReady ? (
                  <p>Refresh your access to start using it in this session.</p>
                ) : school ? (
                  <p>Manage the school licence or ask about access for your staff and students.</p>
                ) : (
                  <p>
                    Use the Teacher Hub to share a question with your class in Coach or Exam Mode.
                  </p>
                )}
              </RequestStatus>
              {approvedAccessReady &&
                school &&
                (hasSchoolRoute() ? (
                  <SchoolLicencePanel user={user} showToast={showToast} />
                ) : (
                  <p>Contact HSC Writing Master support to ask about a school licence.</p>
                ))}
            </>
          )}
          {loaded && isParent && !request && (
            <p>Contact support to add staff access to your parent or guardian account.</p>
          )}
          {showForm && (
            <form id={formId} onSubmit={submit} className="space-y-5" aria-busy={working}>
              {request?.status === 'declined' && (
                <p className={`rounded-xl border px-4 py-3 leading-relaxed ${WAITING}`}>
                  Your last request was declined. Check your details, then send a new one.
                </p>
              )}
              {school && (
                <fieldset disabled={working}>
                  <legend className={CREATOR_FIELD_LABEL}>What would you like to do?</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {INTENTS.map((option) => (
                      <label
                        key={option.value}
                        className={`${creatorChoice(intent === option.value)} flex cursor-pointer items-start gap-3 p-4 focus-within:ring-2 focus-within:ring-accent`}
                      >
                        <input
                          type="radio"
                          name="school-intent"
                          value={option.value}
                          checked={intent === option.value}
                          onChange={() => setIntent(option.value)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-500 focus-visible:outline-none"
                        />
                        <span>
                          <span className="block font-semibold text-[rgb(var(--color-text-primary))]">
                            {option.label}
                          </span>
                          <span className="mt-0.5 block text-xs leading-relaxed">
                            {option.detail}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {school && (
                <div className="grid gap-x-3 gap-y-5 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                  <label className="block">
                    <span className={CREATOR_FIELD_LABEL}>School name</span>
                    <input
                      className={CREATOR_INPUT}
                      required
                      maxLength={160}
                      autoComplete="organization"
                      value={schoolName}
                      onChange={(e) => setSchoolName(e.target.value)}
                    />
                  </label>
                  <label className="block">
                    <span className={CREATOR_FIELD_LABEL}>Suburb or postcode</span>
                    <input
                      className={CREATOR_INPUT}
                      required
                      maxLength={100}
                      value={locality}
                      onChange={(e) => setLocality(e.target.value)}
                    />
                  </label>
                </div>
              )}
              <div className={school ? 'grid gap-x-3 gap-y-5 sm:grid-cols-2' : ''}>
                <label className="block">
                  <span className={CREATOR_FIELD_LABEL}>Full name</span>
                  <input
                    className={CREATOR_INPUT}
                    required
                    maxLength={120}
                    autoComplete="name"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                  />
                </label>
                {school && (
                  <label className="block">
                    <span className={CREATOR_FIELD_LABEL}>Your role at the school</span>
                    <input
                      className={CREATOR_INPUT}
                      required
                      maxLength={100}
                      autoComplete="organization-title"
                      placeholder="Head Teacher English"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                    />
                  </label>
                )}
              </div>
            </form>
          )}
        </div>
        <footer className={CREATOR_FOOTER}>
          <button
            type="button"
            className={CREATOR_SECONDARY_BUTTON}
            onClick={onClose}
            disabled={working}
          >
            {showForm ? 'Cancel' : 'Done'}
          </button>
          {primary}
        </footer>
      </section>
    </div>,
    document.body
  );
};

export default StaffRegistrationModal;
