import { useEffect, useState } from 'react';
import { watchSession } from '../services/sessionWatch';

/**
 * True once the signed-in account's session has gone while this tab was open, until that account
 * signs in again. Always false with nobody signed in, for a guest, and without Supabase.
 */
export const useSessionEnded = (accountId: string | undefined): boolean => {
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    const stop = watchSession(accountId, setEnded);
    return () => {
      stop();
      setEnded(false);
    };
  }, [accountId]);

  return !!accountId && ended;
};
