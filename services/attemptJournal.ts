/**
 * Every marked attempt at a question, kept on this device with its draft and
 * its full feedback, so a student can try again without losing what they
 * first wrote and what the marker said about it.
 *
 * Why a journal of its own:
 *   - `responses` on the server holds only the LATEST attempt per question,
 *     and `response_events` holds marks without words or feedback. Neither can
 *     show "this is what you wrote at 3/6, and this is what earned the fifth
 *     mark". The journal can.
 *   - `services/attemptQueue.ts` is the outbox for attempts not yet sent. It
 *     deletes a row the moment the server has it, and must not be read as a
 *     history.
 *
 * Scope and safety:
 *   - Keyed by owner: the signed-in account id, or `LOCAL_OWNER` for local mode
 *     and guests. A list only ever returns the caller's own rows.
 *   - Nothing here leaves the device. Account deletion clears it
 *     (`discardJournal`, called from services/dataRightsService.ts).
 *   - Where IndexedDB is unavailable (private browsing in some browsers, the
 *     test environment) it falls back to memory for the life of the tab, so the
 *     Try again flow still works for the session rather than failing.
 *   - Capped per question (`MAX_PER_PROMPT`), oldest dropped first, so a
 *     student who resubmits forty times does not fill the device.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { EvaluationResult, WritingMode } from '../types';
import { canonicalPromptId } from '../utils/mergedPrompts';

export const LOCAL_OWNER = 'local';

/** Per question. The first attempt is always kept, so "where you started" survives the cap. */
export const MAX_PER_PROMPT = 20;

export interface JournalAttempt {
  id: string;
  owner: string;
  promptId: string;
  /** ISO timestamp of the marking. */
  at: string;
  /** 1-based, in the order the attempts were marked on this device. */
  attemptNumber: number;
  /** The attempt this one was a retry of, when the student pressed Try again. */
  retryOf?: string;
  draft: string;
  wordCount: number;
  totalMarks: number;
  /** The command verb at the time, so a later edit to the question does not rewrite history. */
  verb: string;
  writingMode?: WritingMode;
  /** The marker's whole result, as the student saw it (any plan redaction already applied). */
  result: EvaluationResult;
  /** Whether the draft leans on AI-written wording. See `judgeAssistance`. */
  assisted: boolean;
  /** The measured share behind `assisted`, 0–1. */
  aiShare: number;
}

interface Journal extends DBSchema {
  attempts: {
    key: string;
    value: JournalAttempt;
    indexes: { owner: string; ownerPrompt: [string, string] };
  };
}

const DB_NAME = 'hsc-writing-attempt-journal';

let dbPromise: Promise<IDBPDatabase<Journal> | null> | null = null;
const memory = new Map<string, JournalAttempt>();

const open = (): Promise<IDBPDatabase<Journal> | null> => {
  if (!dbPromise) {
    dbPromise =
      typeof indexedDB === 'undefined'
        ? Promise.resolve(null)
        : openDB<Journal>(DB_NAME, 2, {
            async upgrade(db, oldVersion, _newVersion, tx) {
              if (oldVersion < 1) {
                const store = db.createObjectStore('attempts', { keyPath: 'id' });
                store.createIndex('owner', 'owner');
                store.createIndex('ownerPrompt', ['owner', 'promptId']);
                return;
              }
              // Version 2: attempts at a question that was merged into another move to it.
              const store = tx.objectStore('attempts');
              const moved = remapMergedAttempts(await store.getAll());
              await Promise.all(moved.map((row) => store.put(row)));
            },
          }).catch(() => null);
  }
  return dbPromise;
};

const byTime = (a: JournalAttempt, b: JournalAttempt) =>
  a.at < b.at ? -1 : a.at > b.at ? 1 : a.attemptNumber - b.attemptNumber;

/**
 * Attempts saved against a question that has since been merged into another,
 * moved onto the merged question. Each owner's attempts there are numbered again
 * in the order they were marked, so "attempt 3" still reads true. Returns only
 * the rows that changed.
 */
export const remapMergedAttempts = (rows: JournalAttempt[]): JournalAttempt[] => {
  const touched = new Set<string>();
  const placed = rows.map((row) => {
    const promptId = canonicalPromptId(row.promptId);
    if (promptId === row.promptId) return row;
    touched.add(`${row.owner}\u0000${promptId}`);
    return { ...row, promptId };
  });
  const changed = new Map<string, JournalAttempt>();
  placed.forEach((row, i) => {
    if (row !== rows[i]) changed.set(row.id, row);
  });
  const groups = new Map<string, JournalAttempt[]>();
  for (const row of placed) {
    const key = `${row.owner}\u0000${row.promptId}`;
    if (touched.has(key)) groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values())
    [...group].sort(byTime).forEach((row, i) => {
      if (row.attemptNumber !== i + 1) changed.set(row.id, { ...row, attemptNumber: i + 1 });
    });
  return [...changed.values()];
};

/** The caller's attempts at one question, oldest first. Never throws. */
export const listAttempts = async (owner: string, promptId: string): Promise<JournalAttempt[]> => {
  try {
    const db = await open();
    const rows = db
      ? await db.getAllFromIndex('attempts', 'ownerPrompt', [owner, promptId])
      : [...memory.values()].filter((a) => a.owner === owner && a.promptId === promptId);
    return rows.sort(byTime);
  } catch {
    return [];
  }
};

/** Every attempt the caller has on this device, oldest first. Never throws. */
export const listAllAttempts = async (owner: string): Promise<JournalAttempt[]> => {
  try {
    const db = await open();
    const rows = db
      ? await db.getAllFromIndex('attempts', 'owner', owner)
      : [...memory.values()].filter((a) => a.owner === owner);
    return rows.sort(byTime);
  } catch {
    return [];
  }
};

/**
 * Adds an attempt and trims the question's history to the cap. Resolves to the
 * stored row, or null when nothing could be stored. Never throws: the journal is
 * a convenience, and a failure here must never cost the student their mark.
 */
export const recordAttempt = async (
  attempt: Omit<JournalAttempt, 'attemptNumber'>
): Promise<JournalAttempt | null> => {
  try {
    const db = await open();
    // Keep numbering and pruning in the same transaction as the insert. A second
    // tab writing the same question reads the first tab's committed history.
    const tx = db?.transaction('attempts', 'readwrite');
    const existing = tx
      ? await tx.store.index('ownerPrompt').getAll([attempt.owner, attempt.promptId])
      : [...memory.values()].filter(
          (row) => row.owner === attempt.owner && row.promptId === attempt.promptId
        );
    const duplicate = existing.find((row) => row.id === attempt.id);
    if (duplicate) {
      await tx?.done;
      return duplicate;
    }
    const attemptNumber = existing.reduce((max, row) => Math.max(max, row.attemptNumber), 0) + 1;
    const row: JournalAttempt = { ...attempt, attemptNumber };
    const all = [...existing, row].sort(byTime);
    // Keep the first attempt and the most recent ones.
    const drop = all.slice(1, 1 + Math.max(0, all.length - MAX_PER_PROMPT));

    if (tx) {
      await Promise.all([
        tx.store.put(JSON.parse(JSON.stringify(row)) as JournalAttempt),
        ...drop.map((d) => tx.store.delete(d.id)),
        tx.done,
      ]);
    } else {
      memory.set(row.id, row);
      drop.forEach((d) => memory.delete(d.id));
    }
    return row;
  } catch {
    return null;
  }
};

/** Removes every attempt of one owner. Used by account deletion. */
export const discardJournal = async (owner: string): Promise<void> => {
  [...memory.values()].forEach((a) => {
    if (a.owner === owner) memory.delete(a.id);
  });
  const db = await open();
  if (!db) return;
  const tx = db.transaction('attempts', 'readwrite');
  const ids = await tx.store.index('owner').getAllKeys(owner);
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done]);
};

/** Change notifications, so every surface reading a question's history refreshes together. */
type Listener = (owner: string, promptId: string) => void;
const listeners = new Set<Listener>();
export const subscribeJournal = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const notifyJournal = (owner: string, promptId: string): void =>
  listeners.forEach((l) => l(owner, promptId));

/** For tests: forget the memory fallback and the cached connection. */
export const resetJournalForTests = (): void => {
  memory.clear();
  dbPromise = null;
};
