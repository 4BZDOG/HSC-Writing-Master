/**
 * The teacher's class records, kept on this device.
 *
 * Holds what the Teacher hub reads: each class (its roll and courses) and every
 * attempt its students handed in. It is the local half of a data source that can
 * move to Supabase: the hub only ever calls the functions below, so a server-backed
 * version can replace them without the screens changing.
 *
 * Scope and safety:
 *   - Every class carries the teacher account that made it (`ownerId`), and a list
 *     only returns that teacher's classes, so two teachers sharing a device do not
 *     see each other's records.
 *   - Nothing here leaves the device. Deleting a class deletes its attempts, and
 *     account deletion clears the teacher's records (`discardClassRecords`).
 *   - Where IndexedDB is unavailable it falls back to memory for the life of the tab.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ClassAttempt, ClassRecord } from '../utils/classRecords';

interface Store extends DBSchema {
  classes: { key: string; value: ClassRecord; indexes: { owner: string } };
  attempts: { key: string; value: ClassAttempt; indexes: { classId: string } };
}

const DB_NAME = 'hsc-writing-class-records';

let dbPromise: Promise<IDBPDatabase<Store> | null> | null = null;
const memoryClasses = new Map<string, ClassRecord>();
const memoryAttempts = new Map<string, ClassAttempt>();

const open = (): Promise<IDBPDatabase<Store> | null> => {
  if (!dbPromise) {
    dbPromise =
      typeof indexedDB === 'undefined'
        ? Promise.resolve(null)
        : openDB<Store>(DB_NAME, 1, {
            upgrade(db) {
              const classes = db.createObjectStore('classes', { keyPath: 'id' });
              classes.createIndex('owner', 'ownerId');
              const attempts = db.createObjectStore('attempts', { keyPath: 'id' });
              attempts.createIndex('classId', 'classId');
            },
          }).catch(() => null);
  }
  return dbPromise;
};

/** IndexedDB refuses frozen or proxied objects from Immer; store plain copies. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const attemptKey = (a: Pick<ClassAttempt, 'classId' | 'id'>) => `${a.classId}:${a.id}`;

type Listener = () => void;
const listeners = new Set<Listener>();
export const subscribeClassRecords = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const notify = () => listeners.forEach((l) => l());

/** The teacher's classes, newest first. */
export const listClasses = async (ownerId: string): Promise<ClassRecord[]> => {
  const db = await open();
  const rows = db
    ? await db.getAllFromIndex('classes', 'owner', ownerId)
    : [...memoryClasses.values()].filter((c) => c.ownerId === ownerId);
  return rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
};

export const saveClass = async (record: ClassRecord): Promise<void> => {
  const db = await open();
  if (db) await db.put('classes', plain(record));
  else memoryClasses.set(record.id, plain(record));
  notify();
};

/** Every attempt in one class, oldest first. */
export const listClassAttempts = async (classId: string): Promise<ClassAttempt[]> => {
  const db = await open();
  const rows = db
    ? await db.getAllFromIndex('attempts', 'classId', classId)
    : [...memoryAttempts.values()].filter((a) => a.classId === classId);
  // The store key is `class:attempt`; hand back the attempt's own id.
  return rows
    .map((row) => ({ ...row, id: row.id.slice(classId.length + 1) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
};

/** Adds attempts to their classes. An attempt already stored is replaced. */
export const putClassAttempts = async (attempts: ClassAttempt[]): Promise<void> => {
  if (!attempts.length) return;
  const rows = attempts.map((a) => plain({ ...a, id: attemptKey(a) }));
  const db = await open();
  if (db) {
    const tx = db.transaction('attempts', 'readwrite');
    await Promise.all([...rows.map((r) => tx.store.put(r)), tx.done]);
  } else {
    rows.forEach((r) => memoryAttempts.set(r.id, r));
  }
  notify();
};

/** Saves a class and the attempts that came with it, as one change. */
export const saveClassWithAttempts = async (
  record: ClassRecord,
  attempts: ClassAttempt[]
): Promise<void> => {
  const db = await open();
  if (db) {
    const tx = db.transaction(['classes', 'attempts'], 'readwrite');
    await Promise.all([
      tx.objectStore('classes').put(plain(record)),
      ...attempts.map((a) => tx.objectStore('attempts').put(plain({ ...a, id: attemptKey(a) }))),
      tx.done,
    ]);
  } else {
    memoryClasses.set(record.id, plain(record));
    attempts.forEach((a) => memoryAttempts.set(attemptKey(a), plain({ ...a, id: attemptKey(a) })));
  }
  notify();
};

/** Removes a class and every attempt in it. */
export const deleteClass = async (classId: string): Promise<void> => {
  const db = await open();
  if (db) {
    const keys = await db.getAllKeysFromIndex('attempts', 'classId', classId);
    const tx = db.transaction(['classes', 'attempts'], 'readwrite');
    await Promise.all([
      tx.objectStore('classes').delete(classId),
      ...keys.map((k) => tx.objectStore('attempts').delete(k)),
      tx.done,
    ]);
  } else {
    memoryClasses.delete(classId);
    [...memoryAttempts.values()]
      .filter((a) => a.classId === classId)
      .forEach((a) => memoryAttempts.delete(a.id));
  }
  notify();
};

/** Removes every class a teacher keeps on this device. Used by account deletion. */
export const discardClassRecords = async (ownerId: string): Promise<void> => {
  const classes = await listClasses(ownerId);
  for (const c of classes) await deleteClass(c.id);
};

/** For tests: forget the memory fallback and the cached connection. */
export const resetClassRecordsForTests = (): void => {
  memoryClasses.clear();
  memoryAttempts.clear();
  dbPromise = null;
};
