import type { User } from '../types';
import { getSupabase } from './supabaseClient';
import { safeGetItem, safeSetItem } from '../utils/storageUtils';

export interface StudentSubjects {
  ids: string[];
  primaryId: string | null;
}

export const studentSubjects = (ids: string[], primaryId: string | null): StudentSubjects => {
  const unique = [...new Set(ids.filter(Boolean))];
  return {
    ids: unique,
    primaryId: primaryId && unique.includes(primaryId) ? primaryId : (unique[0] ?? null),
  };
};

const storageKey = (user: Pick<User, 'accountId' | 'username'>) =>
  `hsc:student-subjects:${user.accountId ?? `demo:${user.username}`}`;

export const discardLocalStudentSubjects = (user: Pick<User, 'accountId' | 'username'>): void => {
  try {
    localStorage.removeItem(storageKey(user));
  } catch {
    // The browser can deny storage access.
  }
};

export const readLocalStudentSubjects = (
  user: Pick<User, 'accountId' | 'username'>
): StudentSubjects | null => {
  const local = safeGetItem<StudentSubjects | null>(storageKey(user), null, (value) => {
    if (!value || typeof value !== 'object') return false;
    const entry = value as StudentSubjects;
    return (
      Array.isArray(entry.ids) &&
      entry.ids.every((id) => typeof id === 'string') &&
      (entry.primaryId === null || typeof entry.primaryId === 'string')
    );
  });
  return local && studentSubjects(local.ids, local.primaryId);
};

export const loadStudentSubjects = async (
  user: Pick<User, 'accountId' | 'username'>
): Promise<StudentSubjects | null> => {
  const local = readLocalStudentSubjects(user);
  if (!user.accountId) return local;
  try {
    const client = await getSupabase();
    if (!client) return local;
    const { data, error } = await client
      .from('student_subject_preferences')
      .select('course_ids, primary_course_id')
      .eq('user_id', user.accountId)
      .maybeSingle();
    if (error || !data) return local;
    const result = studentSubjects(data.course_ids, data.primary_course_id);
    safeSetItem(storageKey(user), result);
    return result;
  } catch {
    return local;
  }
};

/** Returns whether the choice reached the account, or local storage in demo mode. */
export const saveStudentSubjects = async (
  user: Pick<User, 'accountId' | 'username'>,
  selection: StudentSubjects
): Promise<boolean> => {
  const localSaved = safeSetItem(storageKey(user), selection);
  if (!user.accountId) return localSaved;
  try {
    const client = await getSupabase();
    if (!client) return false;
    const { error } = await client.from('student_subject_preferences').upsert({
      user_id: user.accountId,
      course_ids: selection.ids,
      primary_course_id: selection.primaryId,
    });
    return !error;
  } catch {
    return false;
  }
};
