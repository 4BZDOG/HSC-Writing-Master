import { useEffect, useState } from 'react';
import type { User } from '../types';
import {
  loadStudentSubjects,
  readLocalStudentSubjects,
  type StudentSubjects,
} from '../services/studentSubjects';

export const useStudentSubjects = (user: User) => {
  const [selection, setSelection] = useState<StudentSubjects | null>(() =>
    user.role === 'user' ? readLocalStudentSubjects(user) : null
  );
  const [loaded, setLoaded] = useState(!user.accountId || user.role !== 'user');
  const { accountId, username, role } = user;

  useEffect(() => {
    if (!accountId || role !== 'user') return;
    let active = true;
    void loadStudentSubjects({ accountId, username }).then((result) => {
      if (!active) return;
      setSelection(result);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [accountId, username, role]);

  return { selection, setSelection, loaded };
};
