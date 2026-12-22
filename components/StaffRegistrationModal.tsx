import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { GraduationCap, School, X } from 'lucide-react';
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
  CREATOR_BACKDROP,
  CREATOR_BODY,
  CREATOR_CLOSE,
  CREATOR_FIELD_LABEL,
  CREATOR_HEADER,
  CREATOR_ICON_TILE,
  CREATOR_INPUT,
  CREATOR_PRIMARY_BUTTON,
  CREATOR_SHELL,
  CREATOR_TITLE,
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
  const approved = request?.status === 'approved' || (!school && !request && loaded && isStaff);
  const approvedAccessReady = isStaff && (!school || Boolean(user.schoolId));
  const showForm = loaded && !approved && request?.status !== 'pending' && user.role !== 'parent';
  const Icon = school ? School : GraduationCap;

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
            <Icon className="size-5" aria-hidden="true" />
          </div>
          <h2 id="staff-registration-title" className={`${CREATOR_TITLE} flex-1`}>
            {school ? 'School setup' : 'Teacher access'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={working}
            aria-label="Close"
            className={CREATOR_CLOSE}
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </header>
        <div
          className={`${CREATOR_BODY} space-y-4 text-sm text-[rgb(var(--color-text-secondary))]`}
        >
          {error && (
            <p role="alert" className="text-red-700 dark:text-red-300">
              {error}
            </p>
          )}
          {!loaded && !error && <p role="status">Checking your registration…</p>}
          {!loaded && error && (
            <button className={CREATOR_PRIMARY_BUTTON} onClick={() => setLoadAttempt((n) => n + 1)}>
              Retry
            </button>
          )}
          {loaded && request?.status === 'pending' && (
            <div className="space-y-3">
              <p role="status" className="font-semibold text-[rgb(var(--color-text-primary))]">
                {school ? 'School setup requested' : 'Your teacher access request is under review'}
              </p>
              <p>
                We’ll verify your details before granting access. You can check your request in
                Profile → Settings.
              </p>
              <button
                className={CREATOR_PRIMARY_BUTTON}
                onClick={() => {
                  setLoaded(false);
                  setLoadAttempt((n) => n + 1);
                }}
              >
                Check status
              </button>
            </div>
          )}
          {approved && (
            <div className="space-y-4">
              <p role="status">
                {school ? 'Your school setup was approved.' : 'You have teacher access.'}
              </p>
              {!approvedAccessReady ? (
                <button
                  className={CREATOR_PRIMARY_BUTTON}
                  disabled={working}
                  onClick={() => void refreshAccess()}
                >
                  {working ? 'Refreshing…' : 'Refresh access'}
                </button>
              ) : school ? (
                <>
                  <p>Manage the school licence or ask about access for your staff and students.</p>
                  {hasSchoolRoute() ? (
                    <SchoolLicencePanel user={user} showToast={showToast} />
                  ) : (
                    <p>Contact HSC Writing Master support to ask about a school licence.</p>
                  )}
                </>
              ) : (
                <>
                  <p>
                    Use the Teacher Hub to share a question with your class in Coach or Exam mode.
                  </p>
                  <button className={CREATOR_PRIMARY_BUTTON} onClick={onOpenTeacherHub}>
                    Open Teacher Hub
                  </button>
                </>
              )}
            </div>
          )}
          {loaded && user.role === 'parent' && !request && (
            <p>Contact support to add staff access to your parent or guardian account.</p>
          )}
          {showForm && (
            <form onSubmit={submit} className="space-y-4" aria-busy={working}>
              <p>
                {request?.status === 'declined'
                  ? 'Your previous request was declined. You can check your details and send a new request.'
                  : school
                    ? 'Tell us which school you represent. We’ll verify your details before setting up access.'
                    : 'We’ll use the confirmed email on your account to verify your teaching access.'}
              </p>
              <label className={CREATOR_FIELD_LABEL}>
                Full name
                <input
                  className={`${CREATOR_INPUT} mt-2`}
                  required
                  maxLength={120}
                  autoComplete="name"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                />
              </label>
              {school && (
                <>
                  <label className={CREATOR_FIELD_LABEL}>
                    What would you like to do?
                    <select
                      className={`${CREATOR_INPUT} mt-2`}
                      value={intent}
                      onChange={(e) => setIntent(e.target.value === 'join' ? 'join' : 'new')}
                    >
                      <option value="new">Set up my school</option>
                      <option value="join">Join an existing school</option>
                    </select>
                  </label>
                  <label className={CREATOR_FIELD_LABEL}>
                    School name
                    <input
                      className={`${CREATOR_INPUT} mt-2`}
                      required
                      maxLength={160}
                      value={schoolName}
                      onChange={(e) => setSchoolName(e.target.value)}
                    />
                  </label>
                  <label className={CREATOR_FIELD_LABEL}>
                    Suburb or postcode
                    <input
                      className={`${CREATOR_INPUT} mt-2`}
                      required
                      maxLength={100}
                      value={locality}
                      onChange={(e) => setLocality(e.target.value)}
                    />
                  </label>
                  <label className={CREATOR_FIELD_LABEL}>
                    Your role at the school
                    <input
                      className={`${CREATOR_INPUT} mt-2`}
                      required
                      maxLength={100}
                      autoComplete="organization-title"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                    />
                  </label>
                </>
              )}
              <button className={CREATOR_PRIMARY_BUTTON} disabled={working}>
                {working
                  ? 'Sending request…'
                  : school
                    ? 'Request school setup'
                    : 'Request teacher access'}
              </button>
            </form>
          )}
        </div>
      </section>
    </div>,
    document.body
  );
};

export default StaffRegistrationModal;
