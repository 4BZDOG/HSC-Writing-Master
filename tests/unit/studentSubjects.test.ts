import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hasPendingStudentSubjects,
  loadStudentSubjects,
  saveStudentSubjects,
  studentSubjects,
} from '../../services/studentSubjects';

const { from, upsert, getSupabase } = vi.hoisted(() => ({
  from: vi.fn(),
  upsert: vi.fn(),
  getSupabase: vi.fn(),
}));
vi.mock('../../services/supabaseClient', () => ({ getSupabase }));

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
});

describe('student subjects', () => {
  it('deduplicates selected subjects and keeps the starting subject within them', () => {
    expect(studentSubjects(['bio', 'bio', 'maths'], 'chemistry')).toEqual({
      ids: ['bio', 'maths'],
      primaryId: 'bio',
    });
  });

  it('remembers first-login choices and additions while keeping demo accounts apart', async () => {
    expect(
      await saveStudentSubjects({ username: 'demo-one' }, studentSubjects(['maths'], 'maths'))
    ).toBe('device');
    const saved = await loadStudentSubjects({ username: 'demo-one' });
    expect(saved?.ids).toEqual(['maths']);
    expect(await loadStudentSubjects({ username: 'demo-two' })).toBeNull();
    await saveStudentSubjects({ username: 'demo-one' }, studentSubjects(['maths', 'bio'], 'maths'));
    expect(await loadStudentSubjects({ username: 'demo-one' })).toEqual({
      ids: ['maths', 'bio'],
      primaryId: 'maths',
    });
    expect(getSupabase).not.toHaveBeenCalled();
  });

  it('loads server-confirmed preferences on another device and only writes the preference row', async () => {
    const viewer = { username: 'school-student', accountId: 'account-a' };
    upsert.mockResolvedValue({ error: null });
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { course_ids: ['bio'], primary_course_id: 'bio' },
      error: null,
    });
    const eq = vi.fn(() => ({ maybeSingle }));
    from.mockReturnValue({ select: () => ({ eq }), upsert });
    getSupabase.mockResolvedValue({ from });
    expect(await loadStudentSubjects(viewer)).toEqual({ ids: ['bio'], primaryId: 'bio' });
    expect(eq).toHaveBeenCalledWith('user_id', viewer.accountId);
    expect(await saveStudentSubjects(viewer, studentSubjects(['bio', 'maths'], 'bio'))).toBe(
      'account'
    );
    expect(from).toHaveBeenCalledWith('student_subject_preferences');
    expect(upsert).toHaveBeenCalledWith({
      user_id: viewer.accountId,
      course_ids: ['bio', 'maths'],
      primary_course_id: 'bio',
    });
  });

  it('keeps a device-only edit through reload and lets the student retry the save', async () => {
    const viewer = { username: 'school-student', accountId: 'account-a' };
    const savedOnAccount = { course_ids: ['bio'], primary_course_id: 'bio' };
    const edited = studentSubjects(['maths'], 'maths');
    const select = vi.fn(() => ({
      eq: () => ({ maybeSingle: async () => ({ data: savedOnAccount, error: null }) }),
    }));
    from.mockReturnValue({ select, upsert });
    getSupabase.mockResolvedValue({ from });
    upsert.mockResolvedValueOnce({ error: { message: 'Network unavailable' } });

    expect(await saveStudentSubjects(viewer, edited)).toBe('device');
    expect(hasPendingStudentSubjects(viewer)).toBe(true);
    expect(hasPendingStudentSubjects({ username: 'other', accountId: 'account-b' })).toBe(false);
    expect(await loadStudentSubjects(viewer)).toEqual(edited);
    expect(select).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalledTimes(1);

    upsert.mockResolvedValueOnce({ error: null });
    expect(await saveStudentSubjects(viewer, edited)).toBe('account');
    expect(hasPendingStudentSubjects(viewer)).toBe(false);
    savedOnAccount.course_ids = ['bio', 'maths'];
    expect(await loadStudentSubjects(viewer)).toEqual(studentSubjects(['bio', 'maths'], 'bio'));
  });

  it('does not replace a newer device edit when an earlier account read completes', async () => {
    const viewer = { username: 'school-student', accountId: 'account-a' };
    const oldResponse = { data: { course_ids: ['bio'], primary_course_id: 'bio' }, error: null };
    let completeRead!: (response: typeof oldResponse) => void;
    const maybeSingle = vi.fn(
      () =>
        new Promise<typeof oldResponse>((resolve) => {
          completeRead = resolve;
        })
    );
    from.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }), upsert });
    getSupabase.mockResolvedValue({ from });
    const loading = loadStudentSubjects(viewer);
    await vi.waitFor(() => expect(maybeSingle).toHaveBeenCalled());

    const edited = studentSubjects(['maths'], 'maths');
    upsert.mockResolvedValueOnce({ error: null });
    expect(await saveStudentSubjects(viewer, edited)).toBe('account');
    completeRead(oldResponse);
    expect(await loading).toEqual(edited);
  });

  it('does not clear a newer unsynced edit when an earlier save is confirmed', async () => {
    const viewer = { username: 'school-student', accountId: 'account-a' };
    let confirmFirstSave!: (response: { error: null }) => void;
    upsert.mockImplementationOnce(
      () =>
        new Promise<{ error: null }>((resolve) => {
          confirmFirstSave = resolve;
        })
    );
    upsert.mockResolvedValueOnce({ error: { message: 'Network unavailable' } });
    from.mockReturnValue({ upsert });
    getSupabase.mockResolvedValue({ from });
    const firstSave = saveStudentSubjects(viewer, studentSubjects(['bio'], 'bio'));
    await vi.waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));

    const edited = studentSubjects(['maths'], 'maths');
    expect(await saveStudentSubjects(viewer, edited)).toBe('device');
    confirmFirstSave({ error: null });
    expect(await firstSave).toBe('account');
    expect(hasPendingStudentSubjects(viewer)).toBe(true);
    expect(await loadStudentSubjects(viewer)).toEqual(edited);
  });
});
