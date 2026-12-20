import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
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
    await saveStudentSubjects({ username: 'demo-one' }, studentSubjects(['maths'], 'maths'));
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
    expect(await saveStudentSubjects(viewer, studentSubjects(['bio', 'maths'], 'bio'))).toBe(true);
    expect(from).toHaveBeenCalledWith('student_subject_preferences');
    expect(upsert).toHaveBeenCalledWith({
      user_id: viewer.accountId,
      course_ids: ['bio', 'maths'],
      primary_course_id: 'bio',
    });
  });
});
