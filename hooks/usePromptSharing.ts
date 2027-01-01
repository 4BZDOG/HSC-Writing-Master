import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchPromptSharing, type PromptSharing } from '../services/studentSharingService';

/**
 * Where the signed-in student's work on a question stands with sharing. It is read only
 * when they have work on it (`enabled`), and again whenever `refreshKey` changes, since
 * marking shares in the background. Null until it is known.
 */
export const usePromptSharing = (
  promptId: string,
  enabled: boolean,
  refreshKey: string
): { sharing: PromptSharing | null; refresh: () => Promise<PromptSharing | null> } => {
  const [sharing, setSharing] = useState<{ promptId: string; value: PromptSharing | null } | null>(
    null
  );
  // Only the newest read counts, so a slow one cannot put back an older state, or
  // another question's.
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const turn = ++latest.current;
    const value = await fetchPromptSharing(promptId);
    if (turn === latest.current) setSharing({ promptId, value });
    return value;
  }, [promptId]);

  useEffect(() => {
    if (!enabled) return undefined;
    void refresh();
    return () => {
      latest.current++;
    };
  }, [enabled, refresh, refreshKey]);

  return { sharing: sharing?.promptId === promptId ? sharing.value : null, refresh };
};
