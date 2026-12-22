import { useCallback, useEffect, useState } from 'react';
import {
  listPendingStaffRegistrations,
  reviewStaffRegistration,
  type StaffRegistrationRequest,
} from '../../services/staffRegistrationService';
import type { SchoolRow } from '../../services/quotaService';
import {
  CREATOR_INPUT,
  CREATOR_PRIMARY_BUTTON,
  CREATOR_SECONDARY_BUTTON,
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

  return (
    <li className="space-y-3 rounded-xl border border-slate-300 dark:border-white/15 p-4">
      <div>
        <p className="font-semibold">
          {isSchool ? 'School setup' : 'Teacher access'} · {request.contact_name}
        </p>
        <p className="text-sm break-all">{request.contact_email}</p>
      </div>
      {isSchool && (
        <div className="space-y-2">
          <p className="text-sm">
            {request.school_intent === 'join' ? 'Join' : 'Set up'} {request.school_name} ·{' '}
            {request.locality}
          </p>
          <p className="text-sm">Representative’s role · {request.representative_role}</p>
          <label className="block text-sm font-semibold">
            Verified school
            <select
              className={`${CREATOR_INPUT} mt-1`}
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
            <label className="block text-sm font-semibold">
              Verified school name
              <input
                className={`${CREATOR_INPUT} mt-1`}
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
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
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
  onSchoolApproved,
}: {
  schools: SchoolRow[] | null;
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
  }, [load]);

  const onReviewed = (request: StaffRegistrationRequest) => {
    setRequests(
      (previous) =>
        previous?.filter((row) => row.user_id !== request.user_id || row.kind !== request.kind) ??
        null
    );
    if (request.kind === 'school') onSchoolApproved();
  };

  return (
    <section aria-labelledby="staff-queue-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="staff-queue-heading" className="text-base font-semibold">
          Teacher and school requests
        </h3>
        <button type="button" className={CREATOR_SECONDARY_BUTTON} onClick={() => void load()}>
          Refresh requests
        </button>
      </div>
      <p className="text-sm">
        Verify the applicant’s staff role and school before approving access.
      </p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !requests ? (
        <p role="status">Loading requests…</p>
      ) : requests.length === 0 ? (
        <p className="text-sm">No pending requests.</p>
      ) : (
        <ul className="space-y-3">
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
