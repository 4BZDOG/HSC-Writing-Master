import type { Course, Prompt } from '../types';

/**
 * Signed-in drafts on the account, so a second device can pick up an unsubmitted response.
 *
 * This file holds the decisions only: what to take from the account, what to send, and where
 * the two versions disagree. It does no I/O, so every case can be checked directly. The hook
 * (hooks/useDraftSync.ts) does the reading, writing and state.
 *
 * Each device keeps a base: the account revision it last saw for each question, and the text
 * and time that revision held. A question is decided against three things: the text in this
 * library, the base, and the account's copy. Nothing is compared to "the last save" in
 * general, so a device that has been offline for a day decides from the same facts as one
 * that was open a minute ago.
 *
 *   - The account has not moved, and this device changed the text: send it.
 *   - The account moved, and this device has not typed in the text since its base: take the
 *     account's text. Writing from this device is never needed for that.
 *   - The account moved, and this device has typed in the text, and both hold the same text:
 *     the base catches up.
 *   - The account moved, this device typed in the text, and the two differ: a conflict. Neither
 *     copy is overwritten until the student chooses, and both are kept.
 *
 * Time only goes up. The larger total is taken on both sides, so a stale device cannot hand back
 * minutes a student spent.
 */

/** What this device last saw on the account for one question. Revision 0 means never. */
export interface SyncedDraft {
  rev: number;
  text: string;
  elapsed: number;
}

/** Question id (the app's own id) to its base. */
export type SyncBase = Map<string, SyncedDraft>;

/** This device's draft for a question: the library's text and time. */
export interface LocalDraft {
  text: string;
  elapsed: number;
  /**
   * The library holds no draft at all, which is not the same as one the student cleared. A
   * question can lose its draft without anyone typing: it left the library and came back.
   */
  missing?: boolean;
}

/** The account's current draft for a question. */
export interface AccountDraft {
  rev: number;
  text: string;
  elapsed: number;
  updatedAt: string;
}

/** A version that was set aside rather than discarded. */
export interface AccountCopy {
  id: string;
  promptId: string;
  text: string;
  elapsed: number;
  keptAt: string;
}

export interface DraftSyncPlan {
  /**
   * Library text to take from the account. `expect` is the text the decision was made against:
   * the change is applied only where the library still holds it, so typing made since is kept.
   */
  adopt: Map<string, { text: string; elapsed: number; expect: string }>;
  /** Base to move forward: the library already holds the account's text. */
  catchUp: Map<string, SyncedDraft>;
  /** Changes to send, against the revision this device last saw. */
  pushes: Map<string, { text: string; elapsed: number; baseRev: number }>;
  /** The account and this device hold different text, and this device has typed in it. */
  conflicts: Map<string, AccountDraft>;
}

const NOTHING: LocalDraft = { text: '', elapsed: 0, missing: true };
const NEVER_SYNCED: SyncedDraft = { rev: 0, text: '', elapsed: 0 };

const forEachPrompt = (
  courses: Pick<Course, 'topics'>[],
  visit: (prompt: Prompt) => void
): void => {
  for (const course of courses)
    for (const topic of course.topics ?? [])
      for (const subTopic of topic.subTopics ?? [])
        for (const dotPoint of subTopic.dotPoints ?? [])
          for (const prompt of dotPoint.prompts ?? []) visit(prompt);
};

/** Every question in the library that holds a draft or time, keyed by question id. */
export const collectLocalDrafts = (courses: Course[]): Map<string, LocalDraft> => {
  const drafts = new Map<string, LocalDraft>();
  forEachPrompt(courses, (prompt) => {
    if (prompt.userDraft === undefined && !(prompt.draftElapsedSeconds ?? 0)) return;
    drafts.set(prompt.id, {
      text: prompt.userDraft ?? '',
      elapsed: prompt.draftElapsedSeconds ?? 0,
      ...(prompt.userDraft === undefined ? { missing: true } : {}),
    });
  });
  return drafts;
};

/** The sync decision for every question either side holds. Pure: nothing is read or written. */
export const planDraftSync = (
  local: Map<string, LocalDraft>,
  base: SyncBase,
  account: Map<string, AccountDraft>
): DraftSyncPlan => {
  const plan: DraftSyncPlan = {
    adopt: new Map(),
    catchUp: new Map(),
    pushes: new Map(),
    conflicts: new Map(),
  };
  const ids = new Set<string>([...local.keys(), ...account.keys()]);

  for (const id of ids) {
    const here = local.get(id) ?? NOTHING;
    const known = base.get(id) ?? NEVER_SYNCED;
    const there = account.get(id);

    // Nothing on the account for this question. Text starts an account copy; time alone does not.
    if (!there) {
      if (here.text !== '')
        plan.pushes.set(id, { text: here.text, elapsed: here.elapsed, baseRev: known.rev });
      continue;
    }

    // A draft that is missing here was not cleared by the student, so it never empties the account.
    const typedHere = !here.missing && here.text !== known.text;

    // The account has not moved since this device last saw it.
    if (there.rev === known.rev) {
      if (here.missing && there.text !== '') {
        plan.adopt.set(id, {
          text: there.text,
          elapsed: Math.max(here.elapsed, there.elapsed),
          expect: here.text,
        });
      } else if (typedHere || here.elapsed > known.elapsed) {
        plan.pushes.set(id, { text: here.text, elapsed: here.elapsed, baseRev: known.rev });
      } else if (there.elapsed > here.elapsed) {
        plan.adopt.set(id, { text: here.text, elapsed: there.elapsed, expect: here.text });
      }
      continue;
    }

    // The account has moved on. This device has not typed in the text, so take the account's.
    if (!typedHere) {
      plan.adopt.set(id, {
        text: there.text,
        elapsed: Math.max(here.elapsed, there.elapsed),
        expect: here.text,
      });
      continue;
    }

    // Both hold the same text: only the base is behind.
    if (here.text === there.text) {
      plan.catchUp.set(id, { rev: there.rev, text: there.text, elapsed: there.elapsed });
      if (there.elapsed > here.elapsed) {
        plan.adopt.set(id, { text: here.text, elapsed: there.elapsed, expect: here.text });
      }
      continue;
    }

    plan.conflicts.set(id, there);
  }

  return plan;
};

/**
 * Puts the plan's adoptions onto the library (an immer draft, mutated in place). A question the
 * student has typed in since the plan was made keeps their words, but still takes the larger
 * time. Returns what changed, by question id, for the open writing card to follow.
 */
export const applyDraftAdoptions = (
  courses: Course[],
  adopt: DraftSyncPlan['adopt']
): Map<string, { from: string; to: string }> => {
  const changed = new Map<string, { from: string; to: string }>();
  forEachPrompt(courses, (prompt) => {
    const change = adopt.get(prompt.id);
    if (!change) return;
    if (change.elapsed > (prompt.draftElapsedSeconds ?? 0)) {
      prompt.draftElapsedSeconds = change.elapsed;
    }
    const current = prompt.userDraft ?? '';
    if (current !== change.expect || change.text === current) return;
    prompt.userDraft = change.text;
    changed.set(prompt.id, { from: current, to: change.text });
  });
  return changed;
};

/** The base as a plain object, for storage. */
export const baseToRecord = (base: SyncBase): Record<string, SyncedDraft> =>
  Object.fromEntries(base);

/** The base read back from storage. Anything malformed is dropped, not trusted. */
export const baseFromRecord = (record: unknown): SyncBase => {
  const base: SyncBase = new Map();
  if (!record || typeof record !== 'object') return base;
  for (const [id, value] of Object.entries(record as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const { rev, text, elapsed } = value as Record<string, unknown>;
    if (
      typeof rev === 'number' &&
      Number.isInteger(rev) &&
      rev >= 1 &&
      typeof text === 'string' &&
      typeof elapsed === 'number' &&
      Number.isFinite(elapsed) &&
      elapsed >= 0
    ) {
      base.set(id, { rev, text, elapsed });
    }
  }
  return base;
};

/** The id of every question in the library. The account's drafts for any other id are not ours to show. */
export const libraryPromptIds = (courses: Course[]): Set<string> => {
  const ids = new Set<string>();
  forEachPrompt(courses, (prompt) => ids.add(prompt.id));
  return ids;
};
