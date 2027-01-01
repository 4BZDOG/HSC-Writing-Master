import { openDB, type DBSchema } from 'idb';
import { persistResponse, type MarkedAttempt } from './responseService';
import { shareMarkedWork } from './studentSharingService';

interface Queue extends DBSchema {
  attempts: { key: string; value: MarkedAttempt; indexes: { owner: string } };
}

// Only pending submissions live here. Never read another account's drafts.
async function openQueue() {
  return openDB<Queue>('hsc-writing-attempts', 1, {
    upgrade(db) {
      db.createObjectStore('attempts', { keyPath: 'id' }).createIndex('owner', 'owner');
    },
  });
}

export type SyncStatus = 'synced' | 'queued' | 'failed';
const sending = new Map<string, Promise<SyncStatus>>();
export function syncAttempt(attempt: MarkedAttempt, alreadyQueued = false): Promise<SyncStatus> {
  const pending = sending.get(attempt.id);
  if (pending) return pending;
  const task = send(attempt, alreadyQueued).finally(() => sending.delete(attempt.id));
  sending.set(attempt.id, task);
  return task;
}

async function send(attempt: MarkedAttempt, alreadyQueued: boolean): Promise<SyncStatus> {
  let db;
  let durable = alreadyQueued;
  try {
    db = await openQueue();
    if (!alreadyQueued) await db.put('attempts', attempt);
    durable = true;
  } catch {
    /* Storage may be full. Still try the network. */
  }
  try {
    if (!(await persistResponse(attempt))) return durable ? 'queued' : 'failed';
    // Shared only once the marked answer is saved, so the server finds it.
    if (attempt.shareAs) void shareMarkedWork(attempt.promptAppId, attempt.shareAs);
    // A failed cleanup is safe: the server deduplicates by attempt ID.
    await db?.delete('attempts', attempt.id).catch(() => {});
    return 'synced';
  } finally {
    db?.close();
  }
}

export async function resumeAttempts(
  owner: string,
  report: (id: string, status: SyncStatus) => void
) {
  const db = await openQueue();
  try {
    const pending = await db.getAllFromIndex('attempts', 'owner', owner);
    for (const attempt of pending) report(attempt.id, await syncAttempt(attempt, true));
  } finally {
    db.close();
  }
}

// Account deletion must also remove drafts that have not reached the server.
export async function discardAttempts(owner: string) {
  const db = await openQueue();
  try {
    const pending = await db.getAllFromIndex('attempts', 'owner', owner);
    await Promise.all(pending.map((row) => db.delete('attempts', row.id)));
  } finally {
    db.close();
  }
}
