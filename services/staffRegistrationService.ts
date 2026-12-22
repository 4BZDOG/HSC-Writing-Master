import { getSupabase } from './supabaseClient';
import type { StaffRegistrationKind } from '../utils/registrationPath';

export interface StaffRegistrationRequest {
  user_id: string;
  kind: StaffRegistrationKind;
  status: 'pending' | 'approved' | 'declined';
  contact_name: string;
  contact_email: string;
  school_name: string | null;
  locality: string | null;
  representative_role: string | null;
  school_intent: 'new' | 'join' | null;
  requested_at: string;
  decided_at?: string | null;
}

const requireClient = async () => {
  const client = await getSupabase();
  if (!client) throw new Error('Sign in on the hosted site to request access.');
  return client;
};

const REQUEST_FIELDS =
  'user_id,kind,status,contact_name,contact_email,school_name,locality,representative_role,school_intent,requested_at';

export const fetchStaffRegistration = async (
  userId: string,
  kind: StaffRegistrationKind
): Promise<StaffRegistrationRequest | null> => {
  const { data, error } = await (await requireClient())
    .from('staff_registration_requests')
    .select(REQUEST_FIELDS)
    .eq('user_id', userId)
    .eq('kind', kind)
    .maybeSingle();
  if (error) throw new Error('Could not check your request. Try again in a moment.');
  return data as StaffRegistrationRequest | null;
};

export const requestStaffRegistration = async (
  kind: StaffRegistrationKind,
  contactName: string,
  school?: { name: string; locality: string; role: string; intent: 'new' | 'join' }
): Promise<StaffRegistrationRequest> => {
  const { data, error } = await (
    await requireClient()
  ).rpc('request_staff_registration', {
    p_kind: kind,
    p_contact_name: contactName.trim(),
    p_school_name: school?.name.trim(),
    p_locality: school?.locality.trim(),
    p_representative_role: school?.role.trim(),
    p_school_intent: school?.intent,
  });
  if (error || !data) {
    throw new Error(
      error?.code === '42501'
        ? error.message
        : 'Could not send your request. Check the details and try again.'
    );
  }
  return data as StaffRegistrationRequest;
};

export const listPendingStaffRegistrations = async (): Promise<StaffRegistrationRequest[]> => {
  const { data, error } = await (await requireClient())
    .from('staff_registration_requests')
    .select(REQUEST_FIELDS)
    .eq('status', 'pending')
    .order('requested_at')
    .limit(50);
  if (error) throw new Error('Could not load the staff registration queue.');
  return data as StaffRegistrationRequest[];
};

export const reviewStaffRegistration = async (
  request: StaffRegistrationRequest,
  approve: boolean,
  school?: { id: string } | { name: string }
): Promise<void> => {
  const { error } = await (
    await requireClient()
  ).rpc('review_staff_registration', {
    p_user_id: request.user_id,
    p_kind: request.kind,
    p_approve: approve,
    p_requested_at: request.requested_at,
    p_school_id: school && 'id' in school ? school.id : undefined,
    p_new_school_name: school && 'name' in school ? school.name.trim() : undefined,
  });
  if (error) {
    throw new Error(
      error.code === '22023' ? error.message : 'Could not review this request. Try again.'
    );
  }
};
