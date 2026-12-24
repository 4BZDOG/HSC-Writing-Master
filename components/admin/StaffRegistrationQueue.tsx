import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, GraduationCap, RefreshCw, School, UserCheck } from 'lucide-react';
import {
  listPendingStaffRegistrations,
  reviewStaffRegistration,
  type StaffRegistrationRequest,
} from '../../services/staffRegistrationService';
import type { SchoolRow } from '../../services/quotaService';
import { SECTION_TITLE } from '../../utils/adminChrome';
import {
  CREATOR_ALERT,
  CREATOR_FIELD_LABEL,
  CREATOR_ICON_TILE,
  CREATOR_INPUT,
  CREATOR_PRIMARY_BUTTON,
  CREATOR_SECONDARY_BUTTON,
  CREATOR_SELECT,
} from '../../utils/creatorChrome';

const NEW_SCHOOL = 'new';

const ReviewRequest = ({
  request,
  schools,
  onReviewed,
}: {
  request: StaffRegistrationRequest;
  schools: SchoolRow[] | null;
  onReviewed: (request: StaffRegistrationRequest) => void;
}) => {
  const [selection, setSelection] = useState('');
  const [newSchool, setNewSchool] = useState(request.school_name ?? '');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const isSchool = request.kind === 'school';

  const review = async (approve: boolean) => {
    setWorking(true);
    setError('');
    try {
      const school =
        !approve || !isSchool
          ? undefined
          : selection === NEW_SCHOOL
            ? { name: newSchool }
            : { id: selection };
      await reviewStaffRegistration(request, approve, school);
      onReviewed(request);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not review the request.');
    } finally {
      setWorking(false);
    }
  };

  const Icon = isSchool ? School : GraduationCap;
  const facts = [
    ['Email', request.contact_email],
    ...(isSchool
      ? [
          ['School', request.school_name],
          ['Suburb or postcode', request.locality],
          ['Role', request.representative_role],
        ]
      : []),
    ['Sent', new Date(request.requested_at).toLocaleDateString('en-AU', { dateStyle: 'medium' })],
  ];

  return (
    <li className="flex flex-col rounded-panel border border-slate-300 bg-surface-elevated p-4 dark:border-white/10 dark:bg-white/[0.03] sm:p-5">
      <div className="flex items-start gap-4">
        <span className={CREATOR_ICON_TILE}>
          <Icon className="w-5 h-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-[rgb(var(--color-text-primary))]">
            {request.contact_name}
          </p>
          <p className="text-sm text-[rgb(var(--color-text-secondary))]">
            {!isSchool
              ? 'Wants teacher access'
              : request.school_intent === 'join'
                ? 'Wants to join an existing school'
                : 'Wants to set up a new school'}
          </p>
        </div>
      </div>
      <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {facts.map(([term, value]) => (
          <div key={term} className="min-w-0">
            <dt className="t-label text-[rgb(var(--color-text-muted))]">{term}</dt>
            <dd className="mt-0.5 break-words text-sm text-[rgb(var(--color-text-primary))]">
              {value || 'Not given'}
            </dd>
          </div>
        ))}
      </dl>
      {isSchool && (
        <div className="mt-4 grid gap-4 border-t border-slate-200 pt-4 dark:border-white/10 sm:grid-cols-2">
          <label className="block">
            <span className={CREATOR_FIELD_LABEL}>Verified school</span>
            <select
              className={CREATOR_SELECT}
              disabled={working || !schools}
              value={selection}
              onChange={(e) => setSelection(e.target.value)}
            >
              <option value="">{schools ? 'Select a school' : 'School list unavailable'}</option>
              {schools?.map((school) => (
                <option key={school.id} value={school.id}>
                  {school.name}
                </option>
              ))}
              {request.school_intent === 'new' && (
                <option value={NEW_SCHOOL}>Create a new school</option>
              )}
            </select>
          </label>
          {selection === NEW_SCHOOL && (
            <label className="block">
              <span className={CREATOR_FIELD_LABEL}>Verified school name</span>
              <input
                className={CREATOR_INPUT}
                maxLength={160}
                value={newSchool}
                disabled={working}
                onChange={(e) => setNewSchool(e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className={`${CREATOR_ALERT} mt-4`}>
          <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
      <div className="mt-auto pt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className={CREATOR_SECONDARY_BUTTON}
          disabled={working}
          onClick={() => void review(false)}
        >
          Decline
        </button>
        <button
          type="button"
          className={CREATOR_PRIMARY_BUTTON}
          disabled={
            working ||
            (isSchool &&
              (!schools || !selection || (selection === NEW_SCHOOL && !newSchool.trim())))
          }
          onClick={() => void review(true)}
        >
          Approve
        </button>
      </div>
    </li>
  );
};

const StaffRegistrationQueue = ({
  schools,
  refreshKey = 0,
  onSchoolApproved,
}: {
  schools: SchoolRow[] | null;
  /** Goes up each time the dashboard's Refresh is pressed, to read the queue again. */
  refreshKey?: number;
  onSchoolApproved: () => void;
}) => {
  const [requests, setRequests] = useState<StaffRegistrationRequest[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      setRequests(await listPendingStaffRegistrations());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load requests.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const onReviewed = (request: StaffRegistrationRequest) => {
    setRequests(
      (previous) =>
        previous?.filter((row) => row.user_id !== request.user_id || row.kind !== request.kind) ??
        null
    );
    if (request.kind === 'school') onSchoolApproved();
  };

  return (
    <section aria-labelledby="staff-queue-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id="staff-queue-heading" className={`${SECTION_TITLE} flex items-center gap-2`}>
          <UserCheck className="w-3.5 h-3.5" aria-hidden="true" /> Teacher and school requests
        </h3>
        <button
          type="button"
          className="t-label inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-[rgb(var(--color-text-secondary))] transition-colors hover:bg-surface-light hover:text-[rgb(var(--color-text-primary))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:min-h-8"
          onClick={() => void load()}
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Refresh requests
        </button>
      </div>
      <p className="text-xs text-muted light:text-slate-600 mb-3">
        Verify the applicant’s staff role and school before approving access.
      </p>
      {error ? (
        <p role="alert" className={CREATOR_ALERT}>
          <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : !requests ? (
        <p role="status" className="text-sm text-[rgb(var(--color-text-secondary))]">
          Loading requests…
        </p>
      ) : requests.length === 0 ? (
        <p className="rounded-panel border border-dashed border-slate-300 px-4 py-5 text-center text-sm text-[rgb(var(--color-text-secondary))] dark:border-white/15">
          No pending requests.
        </p>
      ) : (
        <ul className={`grid gap-3 ${requests.length > 1 ? 'lg:grid-cols-2' : ''}`}>
          {requests.map((request) => (
            <ReviewRequest
              key={`${request.user_id}:${request.kind}:${request.requested_at}`}
              request={request}
              schools={schools}
              onReviewed={onReviewed}
            />
          ))}
        </ul>
      )}
    </section>
  );
};
export default StaffRegistrationQueue;
