import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { produce } from 'immer';
import type { Course } from '../../types';

/**
 * Saving only the courses that changed (utils/courseChanges.ts, saveCoursesMerged). The real
 * storage code runs against an in-memory stand-in for the `idb` calls it makes. Each "tab" is its
 * own copy of the storage module on that one store, as it is in a browser.
 */

const fake = vi.hoisted(() => {
  const main = new Map<string, unknown>();
  const writes: string[] = [];
  const failPut = { on: false };
  const clone = (v: unknown) => (v === undefined ? undefined : structuredClone(v));
  const store = {
    get: async (key: string) => clone(main.get(key)),
    put: async (value: unknown, key: string) => {
      if (failPut.on) throw new DOMException('quota', 'QuotaExceededError');
      writes.push(key);
      main.set(key, clone(value));
    },
    delete: async (key: string) => void main.delete(key),
  };
  const db = {
    get: (_: string, key: string) => store.get(key),
    put: (_: string, value: unknown, key: string) => store.put(value, key),
    delete: (_: string, key: string) => store.delete(key),
    getAllKeys: async () => [],
    transaction: () => ({ store, done: Promise.resolve() }),
  };
  return { main, writes, failPut, db };
});

vi.mock('idb', () => ({ openDB: vi.fn(async () => fake.db) }));

type Storage = typeof import('../../utils/storageUtils');

const FULL = 'courses_data';
const CHANGED = 'courses_changed';
const REV = 'courses_rev';

const library = (count = 6): Course[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `c${i}`,
    name: `Course ${i}`,
    outcomes: [],
    topics: [
      {
        id: `t${i}`,
        name: 'T',
        subTopics: [
          {
            id: `s${i}`,
            name: 'S',
            dotPoints: [
              { id: `d${i}`, description: 'D', prompts: [{ id: `p${i}`, question: 'Q' }] },
            ],
          },
        ],
      },
    ],
  })) as unknown as Course[];

const promptOf = (courses: Course[], at: number) =>
  courses[at].topics[0].subTopics[0].dotPoints[0].prompts[0];
const draftAt = (courses: Course[] | null | undefined, at: number) =>
  courses ? promptOf(courses, at).userDraft : undefined;
const write = (courses: Course[], at: number, text: string): Course[] =>
  produce(courses, (draft) => {
    promptOf(draft as Course[], at).userDraft = text;
  });

/** One tab: its own storage module, and the little the hook keeps between saves. */
const openTab = async () => {
  vi.resetModules();
  const storage: Storage = await import('../../utils/storageUtils');
  const { collectDrafts } = await import('../../utils/draftMerge');
  const tab = {
    storage,
    courses: [] as Course[],
    rev: null as number | null,
    base: new Map() as ReturnType<typeof collectDrafts>,
    async load() {
      tab.rev = await storage.readCoursesRev();
      tab.courses = (await storage.loadCoursesFromDB())?.data ?? [];
      tab.base = collectDrafts(tab.courses);
    },
    async save() {
      const result = await storage.saveCoursesMerged(tab.courses, {
        knownRev: tab.rev,
        base: tab.base,
      });
      tab.courses = result.merged;
      if (result.status === 'IndexedDB') {
        tab.rev = result.rev;
        tab.base = collectDrafts(result.merged);
      }
      return result;
    },
    async type(at: number, text: string) {
      tab.courses = write(tab.courses, at, text);
      return tab.save();
    },
  };
  await tab.load();
  return tab;
};

/** The library a page opened now would load. */
const asLoaded = async (): Promise<Course[]> => (await openTab()).courses;

beforeEach(() => {
  fake.main.clear();
  fake.main.set(FULL, library());
  fake.main.set(REV, 1);
  fake.writes.length = 0;
  fake.failPut.on = false;
  window.localStorage.clear();
});

afterEach(() => vi.restoreAllMocks());

describe('saving a draft in a library of several courses', () => {
  it('writes the course it is in, and not the library', async () => {
    const tab = await openTab();
    await tab.type(2, 'first words');

    expect(fake.writes).toEqual([CHANGED, REV]);
    expect(JSON.stringify(fake.main.get(CHANGED))).not.toContain('Course 1');
    expect(draftAt(await asLoaded(), 2)).toBe('first words');
  });

  it('keeps every course changed since the last full write', async () => {
    const tab = await openTab();
    await tab.type(2, 'in two');
    await tab.type(4, 'in four');
    await tab.type(2, 'in two, longer');

    expect(fake.writes).not.toContain(FULL);
    const loaded = await asLoaded();
    expect(draftAt(loaded, 2)).toBe('in two, longer');
    expect(draftAt(loaded, 4)).toBe('in four');
  });

  it('carries on from a reload without a full write', async () => {
    await (await openTab()).type(1, 'before the reload');
    const again = await openTab();
    await again.type(3, 'after it');

    expect(fake.writes).not.toContain(FULL);
    const loaded = await asLoaded();
    expect(draftAt(loaded, 1)).toBe('before the reload');
    expect(draftAt(loaded, 3)).toBe('after it');
  });

  it.each([
    ['a course is added', (c: Course[]) => [...c, ...library(7).slice(6)]],
    ['a course is removed', (c: Course[]) => c.slice(1)],
    ['courses change places', (c: Course[]) => [c[1], c[0], ...c.slice(2)]],
    ['most of the library changes', (c: Course[]) => c.map((x) => ({ ...x, name: 'New' }))],
  ])('writes the full record when %s, and drops the small one', async (_, change) => {
    const tab = await openTab();
    await tab.type(0, 'words');
    tab.courses = change(tab.courses);
    await tab.save();

    expect(fake.main.get(FULL)).toEqual(tab.courses);
    expect(fake.main.has(CHANGED)).toBe(false);
    expect(await asLoaded()).toEqual(tab.courses);
  });

  it('writes the full record for a small library, where it costs little', async () => {
    fake.main.set(FULL, library(1));
    await (await openTab()).type(0, 'words');
    expect(fake.writes).toEqual([FULL, REV]);
  });

  it('loses nothing already stored when a write is refused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const tab = await openTab();
    await tab.type(2, 'stored');
    fake.failPut.on = true;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    expect((await tab.type(2, 'refused')).status).toBe('Error');
    expect(draftAt(await asLoaded(), 2)).toBe('stored');

    fake.failPut.on = false;
    await tab.save();
    expect(draftAt(await asLoaded(), 2)).toBe('refused');
  });

  it('is erased with the rest of an account', async () => {
    fake.main.set(`${FULL}:student-a`, library());
    fake.main.set(`${CHANGED}:student-a`, { rev: 1, changed: [] });
    const { storage } = await openTab();
    await storage.discardCourseCache('student-a');
    expect([...fake.main.keys()].filter((key) => key.endsWith(':student-a'))).toEqual([]);
  });
});

describe('leaving the tab', () => {
  it('folds the changes into the full record, at the same revision', async () => {
    const tab = await openTab();
    await tab.type(2, 'words');
    await tab.storage.foldCourseChanges();

    expect(fake.main.get(FULL)).toEqual(tab.courses);
    expect(fake.main.has(CHANGED)).toBe(false);
    expect(fake.main.get(REV)).toBe(tab.rev);

    // And the next save is small again.
    fake.writes.length = 0;
    await tab.type(2, 'more words');
    expect(fake.writes).toEqual([CHANGED, REV]);
    expect(draftAt(await asLoaded(), 2)).toBe('more words');
  });

  it('writes nothing when there is nothing to fold', async () => {
    const tab = await openTab();
    await tab.storage.foldCourseChanges();
    expect(fake.writes).toEqual([]);
  });

  it('is not undone by a tab that folded for this one', async () => {
    const tab = await openTab();
    const original = tab.courses;
    await tab.type(2, 'words');
    // A second tab opens on the same revision and is left, which folds this tab's change.
    await (await openTab()).storage.foldCourseChanges();
    // Back to the very object the first full record was written from.
    tab.courses = original;
    await tab.save();
    expect(draftAt(await asLoaded(), 2)).toBeUndefined();
  });

  it('leaves a library another tab has written since alone', async () => {
    const tab = await openTab();
    await tab.type(2, 'mine');
    const other = await openTab();
    await other.type(3, 'theirs');
    const before = structuredClone(fake.main);
    await tab.storage.foldCourseChanges();
    expect(fake.main).toEqual(before);
  });
});

describe('a tab still running the app from before this', () => {
  /** What that version does: it reads and writes the full record, and bumps the revision. */
  const oldTabSaves = (at: number, text: string) => {
    const rev = (fake.main.get(REV) as number) + 1;
    fake.main.set(FULL, write(fake.main.get(FULL) as Course[], at, text));
    fake.main.set(REV, rev);
  };

  it('finds the drafts of a tab the student has left, and its own save counts', async () => {
    const tab = await openTab();
    await tab.type(2, 'mine');
    await tab.storage.foldCourseChanges();
    oldTabSaves(4, 'from the old tab');

    const loaded = await asLoaded();
    expect(draftAt(loaded, 2)).toBe('mine');
    expect(draftAt(loaded, 4)).toBe('from the old tab');
  });

  it('is not undone by a small record written before its save', async () => {
    const tab = await openTab();
    await tab.type(2, 'older');
    oldTabSaves(2, 'newer');
    expect(draftAt(await asLoaded(), 2)).toBe('newer');
  });
});

describe('any order of events in any number of tabs', () => {
  it('always loads what was last written', async () => {
    // A small fixed-seed generator, so a failure repeats.
    let seed = 20261224;
    const roll = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const tabs = [await openTab(), await openTab(), await openTab()];
    let expected = tabs[0].courses;
    let small = 0;

    for (let step = 0; step < 400; step++) {
      const which = roll(tabs.length);
      const tab = tabs[which];
      const action = roll(10);
      if (action < 6) {
        fake.writes.length = 0;
        const { merged } = await tab.type(roll(tab.courses.length), `step ${step}`);
        expected = merged;
        if (!fake.writes.includes(FULL)) small++;
      } else if (action === 6) {
        // Back to an earlier version of a course, by reference, as an undo can.
        const at = roll(tab.courses.length);
        const before = tab.courses;
        await tab.type(at, 'about to be undone');
        tab.courses = tab.courses.map((course, i) => (i === at ? before[i] : course));
        expected = (await tab.save()).merged;
      } else if (action < 9) {
        await tab.storage.foldCourseChanges();
      } else {
        tabs[which] = await openTab();
      }
      expect(await asLoaded(), `after step ${step}`).toEqual(expected);
    }
    // The run has to have used the small record to have tested anything.
    expect(small).toBeGreaterThan(50);
  });
});
