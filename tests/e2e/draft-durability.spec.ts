import { test, expect, Page, BrowserContext } from '@playwright/test';
import { clearOnboarding, openFirstQuestion, openWorkspace, signIn } from './support/workspace';

/**
 * A student's draft is the one thing this app must never lose. Four ways it
 * was lost, each pinned here against a real browser rather than a mock:
 *
 *  1. Two tabs on the same question clobbered each other: the older tab wrote
 *     its whole library back and reverted the newer tab's draft.
 *  2. The last couple of seconds of typing were lost when the tab closed,
 *     because the write waited on a one-second timer the unload could beat.
 *  3. The footer said "Saved" while storage was refusing every write.
 *  4. Words typed the instant a question opened were never saved, and nor was
 *     anything typed after them, because the app was still waiting to see the
 *     new question's own text in the box.
 */

const RESPONSE = (page: Page) => page.getByLabel('Your response');
const SAVED = /^Saved$/;
const NOT_SAVED = /Not saved/;

// Every wait below is sized for Mobile Safari on a shared CI runner, where one boot of the app
// with the full library takes the better part of a minute and this spec boots it up to three
// times a test. The first WebKit runs timed out on budgets that Chromium met with room to spare.
const SLOW = 60_000;

/**
 * What is actually in IndexedDB for `text`, read from the page's own origin.
 * The footer's "Saved" only says the on-screen state matches the library in
 * memory, so the durability checks read the store itself.
 */
const storeHolds = (page: Page, text: string): Promise<boolean> =>
  page.evaluate(
    (wanted) =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open('hsc-ai-evaluator-db');
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          const read = db
            .transaction('main_store', 'readonly')
            .objectStore('main_store')
            .get('courses_data');
          read.onerror = () => resolve(false);
          read.onsuccess = () => {
            const courses = (read.result ?? []) as Array<{
              topics?: Array<{
                subTopics?: Array<{
                  dotPoints?: Array<{ prompts?: Array<{ userDraft?: string }> }>;
                }>;
              }>;
            }>;
            const found = JSON.stringify(courses).includes(wanted);
            db.close();
            resolve(found);
          };
        };
      }),
    text
  );

/** The id of the question whose stored draft is `text`, read from IndexedDB. */
const draftPromptId = (page: Page, text: string): Promise<string | null> =>
  page.evaluate(
    (wanted) =>
      new Promise<string | null>((resolve) => {
        const open = indexedDB.open('hsc-ai-evaluator-db');
        open.onerror = () => resolve(null);
        open.onsuccess = () => {
          const db = open.result;
          const read = db
            .transaction('main_store', 'readonly')
            .objectStore('main_store')
            .get('courses_data');
          read.onerror = () => resolve(null);
          read.onsuccess = () => {
            type P = { id: string; userDraft?: string };
            type Tree = {
              topics?: Array<{ subTopics?: Array<{ dotPoints?: Array<{ prompts?: P[] }> }> }>;
            };
            let found: string | null = null;
            for (const course of (read.result ?? []) as Tree[])
              for (const topic of course.topics ?? [])
                for (const sub of topic.subTopics ?? [])
                  for (const dp of sub.dotPoints ?? [])
                    for (const p of dp.prompts ?? []) if (p.userDraft === wanted) found = p.id;
            db.close();
            resolve(found);
          };
        };
      }),
    text
  );

/** Opens the question at `index` in the current dot point's question list. */
const openQuestionAt = async (page: Page, index: number): Promise<void> => {
  await page.getByRole('button', { name: 'Change question' }).click();
  await page.getByRole('button', { name: /^Question: / }).click();
  const option = page.getByRole('option', { disabled: false }).nth(index);
  // The list fills a moment after it opens, so the option is awaited rather than clicked on sight.
  await option.waitFor({ state: 'visible', timeout: 20_000 });
  await option.click({ timeout: 30_000 });
  await expect(RESPONSE(page)).toBeVisible({ timeout: 20_000 });
};

/** Moves the open workspace to a different question in the same dot point (the second one). */
const switchToSecondQuestion = (page: Page): Promise<void> => openQuestionAt(page, 1);

/**
 * The first-run import and the curriculum settle a moment after the writing surface appears; a
 * question typed into before they finish can be reset by the reload they cause.
 */
const settle = (page: Page): Promise<void> => page.waitForTimeout(1500);

/** The first tab of a browser: signs in, goes through onboarding and opens a question. */
const openFirstTab = async (context: BrowserContext, minimumQuestions = 1): Promise<Page> => {
  const page = await context.newPage();
  await signIn(page);
  await clearOnboarding(page);
  await openFirstQuestion(page, minimumQuestions);
  await settle(page);
  return page;
};

/**
 * A further tab on the same browser. It shares the first tab's session and the question it was
 * on, so it goes straight to the writing surface: no sign-in, no gate and no guide. Waiting for
 * the surface itself, and not for each of those to fail to appear, saves up to 40 seconds a tab.
 */
const openAnotherTab = async (context: BrowserContext): Promise<Page> => {
  const page = await context.newPage();
  await page.goto('/');
  await expect(RESPONSE(page)).toBeVisible({ timeout: SLOW });
  await settle(page);
  return page;
};

// Tabs open in the `context` fixture, which Playwright closes after each test. These tests
// used to make their own with `browser.newContext()` and never close it, so five copies of the
// app ran on behind every later test in the worker and slowed each one two or three times.
test.describe('draft durability', () => {
  test('a second tab does not revert a draft written in the first', async ({ context }) => {
    // Three tabs are opened on a shared, loaded app, so this takes a while on a busy runner.
    test.setTimeout(480_000);

    // Both tabs load the same question while it is still empty.
    // Some syllabus points have only one free question. Both tabs need the same pair.
    const a = await openFirstTab(context, 2);
    const b = await openAnotherTab(context);

    await RESPONSE(a).fill('alpha draft');
    await expect(a.getByText(SAVED)).toBeVisible({ timeout: SLOW });
    await expect.poll(() => storeHolds(a, 'alpha draft'), { timeout: SLOW }).toBe(true);

    // Tab B, still holding the empty Q1, writes Q2.
    await switchToSecondQuestion(b);
    await RESPONSE(b).fill('beta draft');
    await expect(b.getByText(SAVED)).toBeVisible({ timeout: SLOW });
    await expect.poll(() => storeHolds(b, 'beta draft'), { timeout: SLOW }).toBe(true);

    // The store still holds A's Q1 text after B's write.
    expect(await storeHolds(b, 'alpha draft')).toBe(true);

    // A new tab opens on the question this browser last showed (Q2), so both are checked by choice.
    const c = await openAnotherTab(context);
    await openQuestionAt(c, 0);
    await expect(RESPONSE(c)).toHaveValue('alpha draft');
    await openQuestionAt(c, 1);
    await expect(RESPONSE(c)).toHaveValue('beta draft');
  });

  test('words typed the instant a question opens are saved', async ({ page }) => {
    test.setTimeout(240_000);
    await signIn(page);
    await clearOnboarding(page);
    await openFirstQuestion(page, 2);
    await settle(page);

    // The first question holds words of its own, so its text is what the box has to let go of.
    await RESPONSE(page).fill('alpha draft');
    await expect(page.getByText(SAVED)).toBeVisible({ timeout: SLOW });

    await page.getByRole('button', { name: 'Change question' }).click();
    await page.getByRole('button', { name: /^Question: / }).click();
    const second = page.getByRole('option', { disabled: false }).nth(1);
    await second.waitFor({ state: 'visible', timeout: 20_000 });

    // Switched and typed into without giving the browser a turn in between. A slow machine
    // leaves the same gap for real: this is what made the two-tab test above miss its save.
    await second.evaluate(async (option: HTMLElement) => {
      const shown = () => document.querySelector('button[aria-label^="Question: "]')?.ariaLabel;
      const first = shown();
      option.click();
      for (let i = 0; i < 1000 && shown() === first; i++) await Promise.resolve();
      if (shown() === first) throw new Error('the question did not change');
      const box = document.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Your response"]'
      );
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value'
      )!.set!;
      setValue.call(box, 'beta draft');
      box!.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });

    await expect(RESPONSE(page)).toHaveValue('beta draft');
    await expect(page.getByText(SAVED)).toBeVisible({ timeout: SLOW });
    await expect.poll(() => storeHolds(page, 'beta draft'), { timeout: SLOW }).toBe(true);
    expect(await storeHolds(page, 'alpha draft')).toBe(true);
  });

  test('what is typed just before the tab closes is kept', async ({ context }) => {
    test.setTimeout(360_000);
    const page = await openFirstTab(context);

    const sentence = 'A sentence typed in the instant before the tab is closed.';
    await RESPONSE(page).fill(sentence);
    // Well inside the one-second save delay: the write has to start on the way out.
    await page.waitForTimeout(200);
    // A real unload: the document is replaced, so pagehide and unload fire.
    await page.goto('about:blank');

    const again = await openAnotherTab(context);
    await expect(RESPONSE(again)).toHaveValue(sentence, { timeout: SLOW });
  });

  test('the footer says Not saved when storage refuses the write', async ({ page }) => {
    test.setTimeout(360_000);
    await openWorkspace(page);

    // Both stores refuse. When IndexedDB will not take the library the app falls back to
    // localStorage, where a small library fits, and "Saved" would then be the truth.
    await page.evaluate(() => {
      const w = window as unknown as { __realPut?: unknown; __realSetItem?: unknown };
      const refuse = () => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      };
      w.__realPut = IDBObjectStore.prototype.put;
      w.__realSetItem = Storage.prototype.setItem;
      IDBObjectStore.prototype.put = refuse;
      Storage.prototype.setItem = refuse;
    });

    try {
      await RESPONSE(page).fill('refused draft');
      await expect(page.getByText(NOT_SAVED).first()).toBeVisible({ timeout: SLOW });
      // Several autosave cycles with storage still refusing: never "Saved".
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(1200);
        await expect(page.getByText(SAVED)).toHaveCount(0);
      }
    } finally {
      await page.evaluate(() => {
        const w = window as unknown as {
          __realPut?: typeof IDBObjectStore.prototype.put;
          __realSetItem?: typeof Storage.prototype.setItem;
        };
        if (w.__realPut) IDBObjectStore.prototype.put = w.__realPut;
        if (w.__realSetItem) Storage.prototype.setItem = w.__realSetItem;
      });
    }

    await RESPONSE(page).fill('accepted draft');
    await expect(page.getByText(SAVED)).toBeVisible({ timeout: SLOW });
    await expect(page.getByText(NOT_SAVED)).toHaveCount(0);
  });

  test('a stashed draft does not overwrite a newer stored draft', async ({ context }) => {
    test.setTimeout(360_000);
    const page = await openFirstTab(context);

    await RESPONSE(page).fill('stored draft');
    await expect.poll(() => storeHolds(page, 'stored draft'), { timeout: SLOW }).toBe(true);
    const promptId = await draftPromptId(page, 'stored draft');
    expect(promptId).not.toBeNull();

    // A stash written over a draft that is no longer the stored one.
    await page.evaluate(
      (id) =>
        window.localStorage.setItem(
          'hsc.pendingDraft',
          JSON.stringify({
            promptId: id,
            text: 'older stash',
            prev: 'something else',
            at: Date.now(),
          })
        ),
      promptId
    );
    await page.reload();

    await expect(RESPONSE(page)).toHaveValue('stored draft', { timeout: SLOW });
    expect(await page.evaluate(() => window.localStorage.getItem('hsc.pendingDraft'))).toBeNull();
  });
});
