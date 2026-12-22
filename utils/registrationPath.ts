import { ASSIGNMENT_MODE_PARAM, ASSIGNMENT_PARAM } from './assignmentLink';

export type StaffRegistrationKind = 'teacher' | 'school';

const REGISTRATION_PARAM = 'registration';

export const staffRegistrationKind = (
  value: string | null | undefined
): StaffRegistrationKind | null => (value === 'teacher' || value === 'school' ? value : null);

export const readStaffRegistration = (): StaffRegistrationKind | null =>
  staffRegistrationKind(new URLSearchParams(window.location.search).get(REGISTRATION_PARAM));

export const setStaffRegistrationPath = (kind: StaffRegistrationKind | null): void => {
  const url = new URL(window.location.href);
  if (kind) url.searchParams.set(REGISTRATION_PARAM, kind);
  else url.searchParams.delete(REGISTRATION_PARAM);
  window.history.replaceState(window.history.state, '', url);
};

/** Return only to the app base and carry supported app context through auth. */
export const authReturnUrl = (kind: StaffRegistrationKind | null): string => {
  const url = new URL(import.meta.env.BASE_URL ?? '/', window.location.origin);
  const current = new URLSearchParams(window.location.search);
  for (const name of [ASSIGNMENT_PARAM, ASSIGNMENT_MODE_PARAM]) {
    const value = current.get(name);
    if (value) url.searchParams.set(name, value);
  }
  if (kind) url.searchParams.set(REGISTRATION_PARAM, kind);
  return url.href;
};
