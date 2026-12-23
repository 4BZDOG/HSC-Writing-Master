import { useCallback, useEffect, useRef, useState } from 'react';
import type { Course } from '../types';
import type { ForeignDraftEvent } from './useSyllabusData';
import {
  applyDraftAdoptions,
  baseFromRecord,
  baseToRecord,
  collectLocalDrafts,
  libraryPromptIds,
  planDraftSync,
  type AccountCopy,
  type AccountDraft,
  type LocalDraft,
  type SyncBase,
  type SyncedDraft,
} from '../utils/draftSync';
import { readDraftSyncBase, writeDraftSyncBase } from '../utils/storageUtils';
import {
  DraftRejectedError,
  deleteResponseDraftCopy,
  fetchResponseDraftCopies,
  fetchResponseDrafts,
  keepResponseDraftCopy,
  saveResponseDraft,
  type ResponseDraftSnapshot,
} from '../services/responseDraftService';

/**
 * Keeps a signed-in student's unsubmitted responses in step with their account, so a second
 * device can pick one up (#619).
 *
 * The decisions are in utils/draftSync.ts. This hook runs a cycle: read the account, plan, take
 * what the library should take, send what this device changed, and report what needs the
 * student's choice. A cycle is triggered by a change to the library, by coming back to the tab,
 * by reconnecting, and once a minute while the tab is open. Cycles never overlap; a trigger
 * during one runs another afterwards.
 *
 * Nothing is overwritten on a conflict. The student picks one version, and the other is kept as
 * a copy, so both survive.
 */

export type DraftSyncStatus = 'off' | 'idle' | 'syncing' | 'offline' | 'error';

export interface UseDraftSyncOptions {
  /** A signed-in account on the shared library. Guests and local-only libraries never sync. */
  enabled: boolean;
  /** The account id. The sync base is stored per account, so one account never reads another's. */
  scope?: string;
  /** The library has loaded. */
  ready: boolean;
  courses: Course[];
  /**
   * The question open on the writing card and the words on screen. They reach the library about
   * a second after typing stops, so until the two agree the question is left out of a sync.
   */
  openDraft?: { promptId: string; text: string };
  updateCourses: (recipe: (draft: Course[]) => void) => void;
  announceDraftChanges: (changes: ForeignDraftEvent['changes']) => void;
}

const CHANGE_DELAY_MS = 3000;
const POLL_MS = 60_000;

const NO_DRAFT: LocalDraft = { text: '', elapsed: 0 };

/** This question's draft as the library holds it now. */
const draftOf = (courses: Course[], promptId: string): LocalDraft =>
  collectLocalDrafts(courses).get(promptId) ?? NO_DRAFT;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';

/** Offline only when the browser says so. Any other failure is not the student's connection. */
const failedStatus = (): DraftSyncStatus =>
  typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error';

const groupCopies = (copies: AccountCopy[]): Map<string, AccountCopy[]> => {
  const grouped = new Map<string, AccountCopy[]>();
  for (const copy of copies) {
    const list = grouped.get(copy.promptId) ?? [];
    list.push(copy);
    grouped.set(copy.promptId, list);
  }
  return grouped;
};

/** Same questions, same revisions and texts: keeps the state the cycle already holds. */
const sameConflicts = (a: Map<string, AccountDraft>, b: Map<string, AccountDraft>): boolean => {
  if (a.size !== b.size) return false;
  for (const [promptId, draft] of b) {
    const held = a.get(promptId);
    if (!held || held.rev !== draft.rev || held.text !== draft.text) return false;
  }
  return true;
};

/** Same kept copies in the same order: keeps the state the cycle already holds. */
const sameCopies = (a: Map<string, AccountCopy[]>, b: Map<string, AccountCopy[]>): boolean => {
  if (a.size !== b.size) return false;
  for (const [promptId, list] of b) {
    const held = a.get(promptId);
    if (!held || held.length !== list.length) return false;
    if (held.some((copy, index) => copy.id !== list[index].id || copy.text !== list[index].text)) {
      return false;
    }
  }
  return true;
};

const without = <T>(map: Map<string, T>, key: string): Map<string, T> => {
  const next = new Map(map);
  next.delete(key);
  return next;
};

export const useDraftSync = ({
  enabled,
  scope,
  ready,
  courses,
  openDraft,
  updateCourses,
  announceDraftChanges,
}: UseDraftSyncOptions) => {
  const [status, setStatus] = useState<DraftSyncStatus>('off');
  const [conflicts, setConflicts] = useState<Map<string, AccountDraft>>(() => new Map());
  const [copies, setCopies] = useState<Map<string, AccountCopy[]>>(() => new Map());
  const [actionError, setActionError] = useState<string | null>(null);

  const active = enabled && !!scope && ready;

  // Latest values for the async work below, which must not act on a render that is gone.
  const coursesRef = useRef(courses);
  coursesRef.current = courses;
  const openDraftRef = useRef(openDraft);
  openDraftRef.current = openDraft;
  const updateRef = useRef(updateCourses);
  updateRef.current = updateCourses;
  const announceRef = useRef(announceDraftChanges);
  announceRef.current = announceDraftChanges;
  const conflictsRef = useRef(conflicts);
  conflictsRef.current = conflicts;
  const copiesRef = useRef(copies);
  copiesRef.current = copies;

  const base = useRef<SyncBase>(new Map());
  // The account whose base is loaded. A cycle never runs for any other account.
  const baseScope = useRef<string | undefined>(undefined);
  const running = useRef(false);
  const again = useRef(false);
  // Questions the account has refused for this session. They are not retried until reload.
  const refused = useRef(new Set<string>());
  // Account versions handed to the library, until the library and the screen are seen to hold them.
  const handedOver = useRef(new Map<string, SyncedDraft>());
  // Drafts sent whose answer never came. The account may hold them although this device never heard.
  const unanswered = useRef(new Map<string, { text: string; baseRev: number }>());
  const baseUnsaved = useRef(false);
  // Cycles and the student's choices take turns. A cycle that read the account before a choice
  // was saved would otherwise put the version it had read back over the one just chosen.
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const takeTurn = useCallback((work: () => Promise<void>): Promise<void> => {
    const next = turn.current.then(work);
    turn.current = next.catch(() => {});
    return next;
  }, []);
  const changeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runCycleRef = useRef<() => Promise<void>>(async () => {});

  const refreshCopies = useCallback(async (): Promise<void> => {
    setCopies(groupCopies(await fetchResponseDraftCopies()));
  }, []);

  const cycleOnce = useCallback(async (accountScope: string): Promise<void> => {
    // The account can change while a request is out: on a shared computer the next student may
    // have signed in. Nothing read for one account may be shown to, or sent as, another.
    const left = () => baseScope.current !== accountScope;
    if (left()) return;
    let snapshot: ResponseDraftSnapshot;
    try {
      // The offline line stays up while it is retried, rather than blinking once a minute.
      setStatus((prev) => (prev === 'offline' ? prev : 'syncing'));
      snapshot = await fetchResponseDrafts();
    } catch (error) {
      if (left()) return;
      console.warn('Draft sync could not read the account:', error);
      setStatus(failedStatus());
      return;
    }
    if (left()) return;

    const library = coursesRef.current;
    const ids = libraryPromptIds(library);
    const account = new Map(
      [...snapshot.drafts].filter(([id]) => ids.has(id) && !refused.current.has(id))
    );
    const local = collectLocalDrafts(library);
    // A question the account refused is not sent again this session.
    refused.current.forEach((promptId) => local.delete(promptId));

    // Words still on their way from the screen to the library: decide once they have arrived.
    const open = openDraftRef.current;
    const unsettled =
      open && ids.has(open.promptId) && open.text !== (local.get(open.promptId)?.text ?? '')
        ? open.promptId
        : undefined;
    if (unsettled) {
      account.delete(unsettled);
      local.delete(unsettled);
    }

    // A save that went through although its answer was lost is this device's own version.
    unanswered.current.forEach((sent, promptId) => {
      const there = account.get(promptId);
      if (!there) return;
      if (there.rev === sent.baseRev + 1 && there.text === sent.text) {
        base.current.set(promptId, { rev: there.rev, text: there.text, elapsed: there.elapsed });
        baseUnsaved.current = true;
      }
      unanswered.current.delete(promptId);
    });

    const plan = planDraftSync(local, base.current, account);

    if (plan.adopt.size > 0) {
      const adopted: ForeignDraftEvent['changes'] = [];
      plan.adopt.forEach((change, promptId) => {
        if (change.text !== change.expect) {
          adopted.push({ promptId, previous: change.expect, userDraft: change.text });
          const there = account.get(promptId);
          if (there) {
            handedOver.current.set(promptId, {
              rev: there.rev,
              text: there.text,
              elapsed: there.elapsed,
            });
          }
        }
      });
      updateRef.current((draft) => {
        applyDraftAdoptions(draft, plan.adopt);
      });
      announceRef.current(adopted);
    }

    plan.catchUp.forEach((synced, promptId) => {
      base.current.set(promptId, synced);
      baseUnsaved.current = true;
    });

    const nextConflicts = new Map(plan.conflicts);
    const heldConflict = unsettled && conflictsRef.current.get(unsettled);
    if (unsettled && heldConflict) nextConflicts.set(unsettled, heldConflict);
    let failed = false;
    for (const [promptId, push] of plan.pushes) {
      if (left()) return;
      try {
        const result = await saveResponseDraft({
          promptId,
          text: push.text,
          elapsed: push.elapsed,
          baseRev: push.baseRev,
        });
        if (left()) return;
        if (result.status === 'saved') {
          base.current.set(promptId, { rev: result.rev, text: push.text, elapsed: result.elapsed });
          baseUnsaved.current = true;
          nextConflicts.delete(promptId);
        } else if (result.draft.text === push.text) {
          const { rev, text, elapsed } = result.draft;
          base.current.set(promptId, { rev, text, elapsed });
          baseUnsaved.current = true;
        } else {
          nextConflicts.set(promptId, result.draft);
        }
      } catch (error) {
        if (left()) return;
        if (error instanceof DraftRejectedError) {
          refused.current.add(promptId);
          console.warn('The account refused a draft:', error.message);
        } else {
          console.warn('Draft sync could not send a draft:', error);
          unanswered.current.set(promptId, { text: push.text, baseRev: push.baseRev });
          failed = true;
          break;
        }
      }
    }

    setConflicts((prev) => (sameConflicts(prev, nextConflicts) ? prev : nextConflicts));
    if (baseUnsaved.current) {
      baseUnsaved.current = !(await writeDraftSyncBase(accountScope, baseToRecord(base.current)));
      if (left()) return;
    }
    const nextCopies = groupCopies(snapshot.copies);
    setCopies((prev) => (sameCopies(prev, nextCopies) ? prev : nextCopies));
    setStatus(failed ? failedStatus() : 'idle');
  }, []);

  const runCycle = useCallback(async (): Promise<void> => {
    if (!active || !scope || baseScope.current !== scope) return;
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    try {
      do {
        again.current = false;
        await takeTurn(() => cycleOnce(scope));
      } while (again.current && baseScope.current === scope);
    } finally {
      running.current = false;
    }
    // Asked for by another account while this one's cycle was finishing.
    if (again.current) {
      again.current = false;
      void runCycleRef.current();
    }
  }, [active, scope, cycleOnce, takeTurn]);
  runCycleRef.current = runCycle;

  /** Runs a cycle a moment from now, so a change just made is in the library before it is read. */
  const scheduleCycle = useCallback(() => {
    clearTimeout(changeTimer.current);
    changeTimer.current = setTimeout(() => void runCycleRef.current(), CHANGE_DELAY_MS);
  }, []);

  // Load this account's base, then sync. Leaving the account clears everything shown for it.
  useEffect(() => {
    base.current = new Map();
    baseUnsaved.current = false;
    refused.current.clear();
    handedOver.current.clear();
    unanswered.current.clear();
    if (!enabled || !scope) {
      setConflicts(new Map());
      setCopies(new Map());
      setActionError(null);
      setStatus('off');
      return;
    }
    let cancelled = false;
    void readDraftSyncBase(scope).then((record) => {
      if (cancelled) return;
      base.current = baseFromRecord(record);
      baseScope.current = scope;
      void runCycleRef.current();
    });
    return () => {
      cancelled = true;
      baseScope.current = undefined;
    };
  }, [enabled, scope]);

  // The library and the screen both hold a version the account handed over: typing from here on
  // builds on it. Waiting for the next cycle to notice would call the first words typed after it
  // arrived a conflict. A screen that kept its own words never confirms, so that is still asked.
  // Saved with the next cycle, once the library itself is stored.
  useEffect(() => {
    if (handedOver.current.size === 0) return;
    const local = collectLocalDrafts(courses);
    handedOver.current.forEach((version, promptId) => {
      if ((local.get(promptId)?.text ?? '') !== version.text) return;
      if (openDraft?.promptId === promptId && openDraft.text !== version.text) return;
      handedOver.current.delete(promptId);
      if ((base.current.get(promptId)?.rev ?? 0) >= version.rev) return;
      base.current.set(promptId, version);
      baseUnsaved.current = true;
    });
  }, [courses, openDraft?.promptId, openDraft?.text]);

  // Library changes are sent a moment after the last one.
  useEffect(() => {
    if (!active) return;
    scheduleCycle();
    return () => clearTimeout(changeTimer.current);
  }, [courses, active, scheduleCycle]);

  // Coming back to the tab, reconnecting, and a slow poll for changes made on another device.
  useEffect(() => {
    if (!active) return;
    const refresh = () => void runCycleRef.current();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    const poll = setInterval(onVisible, POLL_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      clearInterval(poll);
    };
  }, [active]);

  /** The student keeps the words on this device. The account's version is kept as a copy. */
  const keepThisVersion = useCallback(
    (promptId: string): Promise<void> =>
      takeTurn(async () => {
        const conflict = conflictsRef.current.get(promptId);
        if (!conflict || !scope || baseScope.current !== scope) return;
        const here = draftOf(coursesRef.current, promptId);
        setActionError(null);
        try {
          const result = await saveResponseDraft({
            promptId,
            text: here.text,
            elapsed: here.elapsed,
            baseRev: conflict.rev,
            keepCopy: true,
          });
          if (result.status === 'saved') {
            base.current.set(promptId, {
              rev: result.rev,
              text: here.text,
              elapsed: result.elapsed,
            });
            await writeDraftSyncBase(scope, baseToRecord(base.current));
            setConflicts((prev) => without(prev, promptId));
          } else {
            setConflicts((prev) => new Map(prev).set(promptId, result.draft));
            setActionError(
              'The other device changed this response again. Check its newer version, then choose.'
            );
          }
          await refreshCopies();
        } catch (error) {
          setActionError(messageOf(error));
        }
      }),
    [scope, refreshCopies, takeTurn]
  );

  /** The student takes the account's words. This device's words are kept as a copy first. */
  const useOtherVersion = useCallback(
    (promptId: string): Promise<void> =>
      takeTurn(async () => {
        const conflict = conflictsRef.current.get(promptId);
        if (!conflict || baseScope.current !== scope) return;
        const here = draftOf(coursesRef.current, promptId);
        setActionError(null);
        try {
          if (here.text.trim() !== '') {
            await keepResponseDraftCopy({ promptId, text: here.text, elapsed: here.elapsed });
          }
          if (baseScope.current !== scope) return;
          handedOver.current.set(promptId, {
            rev: conflict.rev,
            text: conflict.text,
            elapsed: conflict.elapsed,
          });
          updateRef.current((draft) => {
            applyDraftAdoptions(
              draft,
              new Map([
                [promptId, { text: conflict.text, elapsed: conflict.elapsed, expect: here.text }],
              ])
            );
          });
          announceRef.current([{ promptId, previous: here.text, userDraft: conflict.text }]);
          setConflicts((prev) => without(prev, promptId));
          await refreshCopies();
          scheduleCycle();
        } catch (error) {
          setActionError(messageOf(error));
        }
      }),
    [scope, refreshCopies, scheduleCycle, takeTurn]
  );

  /**
   * Puts a kept copy into the response. The response's current words are kept as a copy first,
   * and the copy itself stays until the student removes it, so nothing is lost if the
   * response changed in the meantime.
   */
  const useCopy = useCallback(
    (copyId: string): Promise<void> =>
      takeTurn(async () => {
        const copy = Array.from(copiesRef.current.values())
          .flat()
          .find((candidate) => candidate.id === copyId);
        if (!copy || baseScope.current !== scope) return;
        const here = draftOf(coursesRef.current, copy.promptId);
        setActionError(null);
        try {
          if (here.text.trim() !== '' && here.text !== copy.text) {
            await keepResponseDraftCopy({
              promptId: copy.promptId,
              text: here.text,
              elapsed: here.elapsed,
            });
          }
          updateRef.current((draft) => {
            applyDraftAdoptions(
              draft,
              new Map([
                [copy.promptId, { text: copy.text, elapsed: here.elapsed, expect: here.text }],
              ])
            );
          });
          announceRef.current([
            { promptId: copy.promptId, previous: here.text, userDraft: copy.text },
          ]);
          await refreshCopies();
          scheduleCycle();
        } catch (error) {
          setActionError(messageOf(error));
        }
      }),
    [scope, refreshCopies, scheduleCycle, takeTurn]
  );

  const deleteCopy = useCallback(
    (copyId: string): Promise<void> =>
      takeTurn(async () => {
        if (baseScope.current !== scope) return;
        setActionError(null);
        try {
          await deleteResponseDraftCopy(copyId);
          await refreshCopies();
        } catch (error) {
          setActionError(messageOf(error));
        }
      }),
    [scope, refreshCopies, takeTurn]
  );

  const clearActionError = useCallback(() => setActionError(null), []);

  return {
    status,
    conflicts,
    copies,
    actionError,
    clearActionError,
    keepThisVersion,
    useOtherVersion,
    useCopy,
    deleteCopy,
  };
};
