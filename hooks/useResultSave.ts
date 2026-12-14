import { useCallback, useEffect, useRef, useState } from 'react';
import { resumeAttempts, syncAttempt, type SyncStatus } from '../services/attemptQueue';
import type { MarkedAttempt } from '../services/responseService';

export interface ResultSave {
  state: 'saving' | 'local' | SyncStatus;
  retry?: () => void;
}

export function useResultSave(owner?: string) {
  const [save, setSave] = useState<ResultSave>();
  const current = useRef<string | undefined>(undefined);
  const report = useCallback((id: string, state: SyncStatus) => {
    if (current.current === id) setSave((prev) => ({ ...prev, state }));
  }, []);
  useEffect(() => {
    if (!owner) return;
    let live = true;
    const resume = () =>
      void resumeAttempts(owner, (id, status) => {
        if (live) report(id, status);
      }).catch(() => {
        /* Manual retry remains available if IndexedDB is unavailable. */
      });
    resume();
    window.addEventListener('online', resume);
    return () => {
      live = false;
      window.removeEventListener('online', resume);
    };
  }, [owner, report]);

  const track = useCallback(
    (attempt: MarkedAttempt, local: () => Promise<boolean>, visible: boolean) => {
      const { id } = attempt;
      if (visible) current.current = id;
      const run = async () => {
        if (current.current === id) setSave({ state: 'saving', retry: run });
        const state = owner
          ? await syncAttempt(attempt)
          : (await local().catch(() => false))
            ? 'local'
            : 'failed';
        if (current.current === id) setSave({ state, retry: run });
      };
      void run();
    },
    [owner]
  );
  return { save, track };
}
