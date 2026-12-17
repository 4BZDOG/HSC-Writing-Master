import { useCallback, useSyncExternalStore } from 'react';
import { answersOnOwnText, setAnswersOnOwnText } from '../utils/ownTextAnswer';

/**
 * Whether the reader answers this extract question on a text they studied, and a
 * setter. Remembered per question in this browser (`utils/ownTextAnswer`), and
 * shared by every component showing the question, so a change in one is seen in
 * all of them.
 */
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useOwnTextAnswer = (promptId: string): [boolean, (on: boolean) => void] => {
  const on = useSyncExternalStore(
    subscribe,
    () => answersOnOwnText(promptId),
    () => false
  );
  const set = useCallback(
    (next: boolean) => {
      setAnswersOnOwnText(promptId, next);
      listeners.forEach((listener) => listener());
    },
    [promptId]
  );
  return [on, set];
};
