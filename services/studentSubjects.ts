import type { User } from '../types';
import { getSupabase } from './supabaseClient';
import { generateId } from '../utils/idUtils';
import { safeGetItem, safeSetItem } from '../utils/storageUtils';

export interface StudentSubjects {
  ids: string[];
  primaryId: string | null;
}

type StudentIdentity = Pick<User, 'accountId' | 'username'>;

interface StoredSubjects extends StudentSubjects {
  saveId?: string;
  needsSync?: boolean;
}

type SubjectSaveResult = 'account' | 'device' | 'failed';

export const studentSubjects = (ids: string[], primaryId: string | null): StudentSubjects => {
  const unique = [...new Set(ids.filter(Boolean))];
  return {
    ids: unique,
    primaryId: primaryId && unique.includes(primaryId) ? primaryId : (unique[0] ?? null),
  };
};

const storageKey = (user: StudentIdentity) =>
  `hsc:student-subjects:${user.accountId ?? `demo:${user.username}`}`;

export const discardLocalStudentSubjects = (user: StudentIdentity): void => {
  try {
    localStorage.removeItem(storageKey(user));
  } catch {
    // The browser can deny storage access.
  }
};

const readStoredSubjects = (user: StudentIdentity): StoredSubjects | null =>
  safeGetItem<StoredSubjects | null>(storageKey(user), null, (value) => {
    if (!value || typeof value !== 'object') return false;
    const entry = value as StoredSubjects;
    return (
      Array.isArray(entry.ids) &&
      entry.ids.every((id) => typeof id === 'string') &&
      (entry.primaryId === null || typeof entry.primaryId === 'string') &&
      (entry.saveId === undefined || typeof entry.saveId === 'string') &&
      (entry.needsSync === undefined || typeof entry.needsSync === 'boolean')
    );
  });

const selectionFrom = (stored: StoredSubjects | null): StudentSubjects | null =>
  stored && studentSubjects(stored.ids, stored.primaryId);

export const readLocalStudentSubjects = (user: StudentIdentity): StudentSubjects | null =>
  selectionFrom(readStoredSubjects(user));

export const hasPendingStudentSubjects = (user: StudentIdentity): boolean =>
  Boolean(user.accountId && readStoredSubjects(user)?.needsSync);

export const loadStudentSubjects = async (
  user: StudentIdentity
): Promise<StudentSubjects | null> => {
  const local = readStoredSubjects(user);
  // An explicit save lets the student review their device-only choices before
  // pushing them over any changes made on another device.
  if (!user.accountId || local?.needsSync) return selectionFrom(local);
  try {
    const client = await getSupabase();
    if (!client) return readLocalStudentSubjects(user);
    const { data, error } = await client
      .from('student_subject_preferences')
      .select('course_ids, primary_course_id')
      .eq('user_id', user.accountId)
      .maybeSingle();
    const current = readStoredSubjects(user);
    if (error || !data || current?.saveId !== local?.saveId) return selectionFrom(current);
    const result = studentSubjects(data.course_ids, data.primary_course_id);
    safeSetItem(storageKey(user), { ...result, saveId: current?.saveId });
    return result;
  } catch {
    return readLocalStudentSubjects(user);
  }
};

export const saveStudentSubjects = async (
  user: StudentIdentity,
  selection: StudentSubjects
): Promise<SubjectSaveResult> => {
  const key = storageKey(user);
  if (!user.accountId) return safeSetItem(key, selection) ? 'device' : 'failed';

  const saveId = generateId('subjects');
  const fallback = safeSetItem(key, { ...selection, saveId, needsSync: true })
    ? 'device'
    : 'failed';
  try {
    const client = await getSupabase();
    if (!client) return fallback;
    const { error } = await client.from('student_subject_preferences').upsert({
      user_id: user.accountId,
      course_ids: selection.ids,
      primary_course_id: selection.primaryId,
    });
    if (error) return fallback;
    // A delayed confirmation must never clear a newer edit from another tab.
    if (readStoredSubjects(user)?.saveId === saveId) safeSetItem(key, { ...selection, saveId });
    return 'account';
  } catch {
    return fallback;
  }
};
