import { createContext, useContext } from 'react';
import type { User } from '../types';

/**
 * The signed-in person, for panels that are memoised.
 *
 * The lock checks (`isFeatureLocked`, `isSampleAnswerLocked`) read the plan from storage, not
 * from a prop. A panel that skips the re-render on every keystroke would therefore go on showing
 * a lock after its reader upgraded, or stay open after a licence lapsed. Calling `useViewer()` in
 * the panel re-renders it when the account changes, and only then.
 */
export const ViewerContext = createContext<User | null>(null);

export const useViewer = (): User | null => useContext(ViewerContext);
