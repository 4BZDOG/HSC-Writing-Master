import { readFileSync } from 'node:fs';
import { expect, Locator, Page } from '@playwright/test';

/**
 * Getting to a question, shared by every spec that needs one.
 *
 * Each spec grew its own copy of these three steps, and by the third they had
 * started to disagree about timeouts. They are the app's front door, not the
 * subject of any one test, so they live here.
 */

/** The one syllabus a test gets unless it asks for them all: a real shipped file, and a small one. */
const TEST_COURSE_FILE = 'HSCEnterpriseComputing09122025.json';
/**
 * The one beside it, for a test about a library of more than one. It has to come after the first
 * in the course list, where `openFirstQuestion` takes the top one.
 */
const SECOND_COURSE_FILE = 'HSCSoftwareEngineering09122025.json';

/** The course list that ships. The app is served this same file. */
const MANIFEST = JSON.parse(
  readFileSync(new URL('../../../public/courseData/manifest.json', import.meta.url), 'utf8')
) as { entries: { file: string }[] };

/**
 * Offer the app one or two shipped syllabuses instead of every one.
 *
 * The first-run picker downloads every file in the manifest, about 50 MB, and
 * its "Add N syllabuses" button then saves 38 MB of it to IndexedDB twice over,
 * once as a backup. Every test starts from an empty browser, so every test paid
 * for that before it began, and again on each reload: opening a question took
 * 14 seconds on Chromium against 8 with one course, and a reload 3.8 seconds
 * against 0.7. Hardly any test is about how many courses there are.
 *
 * Only the manifest is cut. The courses themselves are the files that ship.
 *
 * It is read from disk, not with `route.fetch()`. A test can end while the app is still
 * asking for it, and Playwright fails a test whose page closes in the middle of that fetch.
 */
const offerOnly = async (page: Page, files: string[]): Promise<void> => {
  const entries = MANIFEST.entries
    .filter((entry) => files.includes(entry.file))
    .map((entry) => ({ ...entry, selected: true }));
  if (entries.length !== files.length) {
    throw new Error(`${files.join(' or ')} is not in the manifest, so name another course here`);
  }
  await page.route('**/courseData/manifest.json', (route) =>
    route.fulfill({ json: { ...MANIFEST, entries } })
  );
};

/**
 * Hold the drifting background still (`AmbientAurora`).
 *
 * It is five large blended shapes that never stop moving, behind every screen, and
 * a CI runner has no graphics card. So the whole page is drawn again for each frame:
 * a question left open and untouched kept one processor core busy on Chromium, and
 * 0.15 of a core with the background still. WebKit draws the same page at two to
 * three times the resolution. No spec is about the background, and everything else
 * that moves still does.
 */
const stillBackground = (page: Page): Promise<void> =>
  page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '.aurora * { animation: none !important; }';
      document.head.append(style);
    });
  });

/** How many shipped syllabuses the app is offered. */
interface CourseOffer {
  courses?: 'one' | 'two' | 'all';
}

/**
 * What every page needs before its first `goto`: the background held still, and one course
 * on offer. `signIn` does this. A spec that opens the app itself (a guest, a parent) calls it.
 */
export const prepareApp = async (
  page: Page,
  { courses = 'one' }: CourseOffer = {}
): Promise<void> => {
  await stillBackground(page);
  if (courses === 'one') await offerOnly(page, [TEST_COURSE_FILE]);
  if (courses === 'two') await offerOnly(page, [TEST_COURSE_FILE, SECOND_COURSE_FILE]);
};

/** The mock accounts a spec can sign in as. */
export type MockAccount = 'user' | 'teacher' | 'admin';

/**
 * Sign in as one of the mock accounts. `user` is the free tier, which is what
 * most specs want; `admin` holds the most permissive plan, so it is the one to
 * use when a spec needs a feature the free tier has withheld (the answer
 * rewrite, PDF export). `teacher` is the third: it holds Plus through the
 * staff perk, which makes it the account with NOTHING locked and no
 * subscription of its own — the case the paywall's routing has to answer
 * without ever showing it a lock.
 *
 * `courses: 'two'` is for a spec about how a library of several is saved.
 * `courses: 'all'` offers every shipped syllabus, for a spec that needs a
 * particular one or walks across several. It costs about six seconds a test on
 * Chromium and more on WebKit, so ask for it only then.
 */
export const signIn = async (
  page: Page,
  account: MockAccount = 'user',
  options: CourseOffer = {}
): Promise<void> => {
  await prepareApp(page, options);
  await page.goto('/');
  await page.fill('#username', account);
  await page.fill('#password', account);
  await page.click('button[type=submit]');
};

/**
 * The accessible name of the writing card's Evaluate button, for
 * `getByRole('button', { name: EVALUATE_BUTTON })`.
 *
 * It is not simply `/^Evaluate/`, which used to be enough. The verb ribbon's top
 * tier is called "Evaluate, Synthesise & Create", and its header button is
 * named after it — formerly behind a system emoji, so the name began with a
 * trophy and no prefix match could reach it; now behind an `aria-hidden` icon,
 * so the name begins with the word. Both buttons are in the document whenever a
 * question is open (the ribbon is only inert while shut, and Playwright does not
 * treat `inert` as hidden), and a locator that matches two is a strict-mode
 * failure rather than a choice.
 *
 * Not `exact: true` either. On a desktop viewport the button carries its
 * keyboard hint, so its name is "Evaluate Ctrl ↵" and an exact match finds
 * nothing; on a phone the hint is hidden and the name is just "Evaluate". What
 * tells the two buttons apart on both is that the tier header is "Evaluate" and
 * then a COMMA, so the pattern is the word at the start, not followed by one.
 */
export const EVALUATE_BUTTON = /^Evaluate(?!,)/;

/**
 * The charter gate, then the quick-start guide, then the bundled curriculum.
 *
 * `appearWithin` is how long each of the three is given to show up. A fresh
 * sign-in needs the full 20 seconds: they animate in after the mock login's
 * deliberate delay. A further tab on a session that has already been through
 * onboarding will see none of them, and at 20 seconds each that is a minute of
 * waiting for nothing, which is what took `draft-durability`'s two-tab test past
 * its 120 seconds on Mobile Safari. Such a caller passes a short wait instead.
 */
export const clearOnboarding = async (page: Page, appearWithin = 20_000): Promise<void> => {
  // The gate animates in after the mock login's deliberate delay, so wait for
  // it rather than sampling — a bare `count()` here is always zero.
  const agree = page.getByRole('button', { name: /agree and continue/i });
  await agree.waitFor({ state: 'visible', timeout: appearWithin }).catch(() => {});
  if (await agree.count()) {
    // Scoped to the gate's own dialog. A bare page-wide `getByRole('checkbox')`
    // now competes with the first-run syllabus import, which renders eight of
    // its own behind the gate — and on the guest path gets there first. Unscoped
    // it is either the wrong checkbox or a strict-mode violation, depending on
    // which of the two wins the race.
    // Bounded at 30 s, so a click that cannot land fails loudly rather than hanging
    // for the rest of the test. Not shorter: WebKit settles these slowly on a loaded
    // runner, and a shorter bound fails a click that would have landed.
    const gate = page.getByRole('dialog').filter({ has: agree });
    await gate.getByRole('checkbox').first().check({ timeout: 30_000 });
    await agree.click({ timeout: 30_000 });
    await agree.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {});
  }
  await clearFirstRun(page, appearWithin);
};

/**
 * What a first run shows once the charter is answered: the subject picker, if there are
 * courses to add, and then the quick-start guide. For a spec that answers the charter itself.
 */
export const clearFirstRun = async (page: Page, appearWithin = 20_000): Promise<void> => {
  const guideDialog = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('button', { name: /getting started/i }) });
  // First run offers the subject picker before the guide, so take it first. Its
  // "Add N syllabuses" button saves the subjects and closes the picker, and only
  // then does the guide open.
  // "Add N syllabuses" — the button used to read "Import N Items", which named
  // a database operation on a count of records rather than the thing a teacher
  // is actually doing.
  const importButton = page.getByRole('button', { name: /add \d+ syllabus(es)?/i });
  // Whichever comes first. Not every account is offered courses, and waiting for a picker
  // that never comes costs the whole of `appearWithin` with the guide already open.
  await importButton
    .or(guideDialog)
    .first()
    .waitFor({ state: 'visible', timeout: appearWithin })
    .catch(() => {});
  if (await importButton.count()) {
    await importButton.first().click();
    await importButton.waitFor({ state: 'hidden', timeout: 20_000 }).catch(() => {});
  }

  // Dismiss the quick-start guide by firing ITS OWN button's handler, and
  // check that it actually went.
  //
  // This used to be a bare `page.keyboard.press('Escape')` whose follow-up
  // wait swallowed its own timeout. Two things defeat that. The guide animates
  // in after the mock login's deliberate delay, so under load the keystroke
  // can arrive before the modal is listening; and when the guide and the
  // curriculum-import prompt were open at once, a single Escape was arbitrated
  // by `useEscapeKey`'s stack to whichever registered last and the guide stayed
  // put. The picker is now taken first, so the two are no longer open together.
  //
  // Replacing it with a real `.click()` swapped one swallowed failure for
  // another. On Mobile Safari — iPhone 12, so a 390px viewport at a device
  // pixel ratio of 3 — the click never got past Playwright's "visible, enabled
  // and stable" wait inside the five-second budget it was given, on a runner
  // already hosting two WebKit workers and two Vite dev servers. Chromium
  // resolves the same click in about 100ms. Three attempts each ate their
  // budget in silence, the guide stayed open, and the NEXT click in the helper
  // spent the whole 120-second test timeout being told the guide's backdrop
  // "intercepts pointer events" — which is how one un-dismissed modal produced
  // nine failures across three unrelated specs.
  //
  // So this helper no longer re-proves the guide's buttons are clickable on
  // every spec that merely wants past them. `dispatchEvent` runs the React
  // handler without the actionability wait, and `paywall.spec.ts` pins the
  // real thing — that the X is reachable by a genuine click at a phone width,
  // which is where it was covered until this branch.
  //
  // Scoped by the dialog that contains the guide's own tabs, so it cannot pick
  // up the import prompt's buttons or a toast's "Close notification".
  await guideDialog.waitFor({ state: 'visible', timeout: appearWithin }).catch(() => {});
  if (await guideDialog.count()) {
    // "Start writing" rather than the header's X: it is the guide's own
    // primary action and the one a student actually presses. `.last()` because
    // both it and the X match, and the footer comes later in the DOM.
    await guideDialog
      .getByRole('button', { name: /start writing|^close$/i })
      .last()
      .dispatchEvent('click', undefined, { timeout: 30_000 });
    // Loud, and at the point of the problem. A swallowed failure here reports
    // itself two minutes later as an unrelated click on an unrelated spec.
    await expect(guideDialog).toHaveCount(0, { timeout: 20_000 });
  }
};

/** A picker's trigger, found by the placeholder or the label it now shows. */
const pickerNamed = (page: Page, text: string): Locator =>
  page.locator('button[aria-haspopup="listbox"]', { hasText: text });

/**
 * Opens a picker and waits for its options. Re-opens it if the list came up
 * empty, and returns false when nothing showed, so the caller decides whether
 * that is an error.
 *
 * The options are populated from the curriculum import that `clearOnboarding`
 * has just kicked off, so a picker opened in the gap between "the trigger
 * exists" and "the courses are in IndexedDB" renders no options at all — and a
 * single `waitFor` on a list that will never fill just burns its timeout.
 * Re-opening is what actually re-reads the data.
 */
const openPicker = async (page: Page, trigger: Locator): Promise<boolean> => {
  const option = page.getByRole('option').first();
  for (let attempt = 0; attempt < 3; attempt++) {
    // Bounded, because an unbounded click waits for the picker to be "stable"
    // for as long as the test has left. Under load it can stay in motion for
    // minutes, and the test hung that way twice with no assertion to say why.
    // A click that times out is retried below like an empty list.
    await trigger
      .first()
      .click({ timeout: 30_000 })
      .catch(() => {});
    try {
      await option.waitFor({ state: 'visible', timeout: 5_000 });
      return true;
    } catch {
      // Shut the empty list before trying again, or the next click re-opens
      // onto the same stale popup.
      await page.keyboard.press('Escape').catch(() => {});
    }
  }
  return false;
};

/**
 * How many dot points the walk tries before it gives up. Every dot point in the
 * bundled curriculum has a question, and most have one a free account can open,
 * so the walk seldom needs more than its first.
 */
const DOT_POINTS_TO_TRY = 8;

/**
 * Walk the dot point and question pickers down to a question this account can
 * open.
 *
 * A free account sees the questions above its tier ceiling, but disabled, and
 * the list is sorted by tier. A dot point whose questions are all above the
 * ceiling (Business Studies' first one, two tier-5 questions) therefore puts a
 * disabled option first. Clicking that waits for an enabled state that never
 * comes, and the first attempt timed out on it about one run in ten. The second
 * attempt cleared storage, the course list came back in another order, and it
 * passed, which is why it looked like a flake. The course at the top of the
 * picker is not the same from run to run, so neither is the first dot point.
 *
 * So this takes the first option that is enabled, and when a dot point has none,
 * closes the question list and takes the next dot point.
 */
const pickOpenableQuestion = async (page: Page, minimumQuestions: number): Promise<void> => {
  const questionTrigger = pickerNamed(page, 'Select question…');

  for (let index = 0; index < DOT_POINTS_TO_TRY; index++) {
    // The dot point may already be taken (the app selects the first one for a
    // path that stops short of it), so the picker is found by position, not label.
    const dotPointTrigger = await dotPointPicker(page);
    if (!(await openPicker(page, dotPointTrigger))) {
      await page.getByRole('option').first().waitFor({ state: 'visible', timeout: 10_000 });
    }
    await page.getByRole('option').nth(index).click({ timeout: 30_000 });

    if (await openPicker(page, questionTrigger)) {
      const selectable = page.getByRole('option', { disabled: false });
      if ((await selectable.count()) >= minimumQuestions) {
        await selectable.first().click({ timeout: 30_000 });
        return;
      }
    }
    // Too few unlocked questions: close the list before the next dot point.
    await page.keyboard.press('Escape').catch(() => {});
  }
  throw new Error(
    `none of the first ${DOT_POINTS_TO_TRY} dot points in the picker has ${minimumQuestions} openable question(s)`
  );
};

/**
 * The focus picker's trigger text: "All of this syllabus point" with no focus
 * areas chosen, or the count once some are ("1 focus area", "2 focus areas").
 * The count is why the dot-point picker cannot skip it by one fixed string.
 */
const FOCUS_PICKER_LABEL = /^(All of this syllabus point|\d+ focus areas?)$/;

/**
 * The dot-point picker: the nearest picker above the question picker, skipping
 * the focus refinement that can sit between the two. Before a dot point is taken
 * there is no question picker yet, so the dot-point picker is the last one. Its
 * own label changes as soon as a dot point is taken, so the position is what
 * stays put.
 */
const dotPointPicker = async (page: Page): Promise<Locator> => {
  const pickers = page.locator('button[aria-haspopup="listbox"]');
  const labels = await pickers.allTextContents();
  const question = labels.findIndex((label) => label.includes('Select question…'));
  const above = question < 0 ? labels.length : question;
  for (let i = above - 1; i >= 0; i--) {
    if (!FOCUS_PICKER_LABEL.test(labels[i].trim())) return pickers.nth(i);
  }
  throw new Error('no dot-point picker on the page');
};

/**
 * Walk the syllabus picker down to a question this account can open, taking the
 * first option at each level that is open to it. Deliberately data-agnostic: the
 * bundled curriculum can change without this needing to know any ids.
 */
export const openFirstQuestion = async (page: Page, minimumQuestions = 1): Promise<void> => {
  for (const placeholder of ['Select course…', 'Select topic…', 'Select sub-topic…']) {
    const trigger = pickerNamed(page, placeholder);
    if (!(await trigger.count())) continue; // already chosen for us
    if (!(await openPicker(page, trigger))) {
      // Still nothing after the re-opens: wait with the message that names it.
      await page.getByRole('option').first().waitFor({ state: 'visible', timeout: 10_000 });
    }
    await page.getByRole('option').first().click({ timeout: 30_000 });
  }
  await pickOpenableQuestion(page, minimumQuestions);
  await expect(page.getByRole('heading', { name: /Writing Prompt/i })).toBeVisible({
    timeout: 20_000,
  });
  await settleVerbRibbon(page);
};

/**
 * Wait for the verb ribbon to finish folding.
 *
 * Choosing a question folds the syllabus navigator down to a breadcrumb, and
 * the ribbon folds with it — a 700ms `grid-rows` transition on a panel about
 * 700px tall. The question card renders long before that finishes, so a spec
 * that measured the page as soon as it appeared was measuring a document still
 * losing height under it: `modal-scroll` read a scroll offset, the panel
 * collapsed, the browser clamped the offset, and the scroll lock pinned the
 * page somewhere the test had never asked for.
 *
 * Waiting on the panel's own height rather than on a timeout, so this stays
 * true if the animation is ever retuned.
 */
export const settleVerbRibbon = async (page: Page): Promise<void> => {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const toggle = document.querySelector(
            'button[aria-label*="command verb hierarchy" i][aria-controls]'
          );
          if (!toggle) return 0;
          const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
          return panel ? Math.round(panel.getBoundingClientRect().height) : 0;
        }),
      { timeout: 15_000 }
    )
    .toBe(0);
};

/**
 * Unfold the verb ribbon, so what is inside it can be looked at.
 *
 * It is shut beneath the breadcrumb by design, and what it hides is the largest
 * block of tier-coloured text in the application — six tier cards, thirty-eight
 * verb chips, a detail card and a timeline, all of them drawn from the same
 * `getBandConfig` palette that every light-theme defect this project has shipped
 * came out of. Until the ribbon rendered in this state at all, no e2e test had
 * ever seen a pixel of it.
 *
 * Note what the contrast audit still cannot say about it, so the green tick is
 * not read as more than it is: anything whose background resolves to a gradient
 * is returned `unassessable`, which covers the tier underline and the current
 * tier card's header; and anything on a saturated tier fill is measured but not
 * gated, because `neutralBackground` is false for amber and green. The
 * tier-coloured text in this component is still partly on the honour system.
 */
export const openVerbRibbon = async (page: Page): Promise<void> => {
  const toggle = page.getByRole('button', { name: /command verb hierarchy reference/i });
  if (!(await toggle.count())) return;
  if ((await toggle.first().getAttribute('aria-expanded')) === 'false') {
    await toggle.first().click();
  }
  await expect(toggle.first()).toHaveAttribute('aria-expanded', 'true');
  // The panel opens on the same 700ms transition it folds on, and a reading
  // taken mid-animation is a reading of a half-height panel.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const button = document.querySelector(
            'button[aria-label*="command verb hierarchy" i][aria-controls]'
          );
          if (!button) return 0;
          const panel = document.getElementById(button.getAttribute('aria-controls') ?? '');
          return panel ? Math.round(panel.getBoundingClientRect().height) : 0;
        }),
      { timeout: 15_000 }
    )
    .toBeGreaterThan(200);
};

/**
 * Put a draft in the editor.
 *
 * This exists because of what the contrast sweep could not see. The suite
 * opened a question and measured, which is one screen in ONE state — and three
 * of the surfaces carrying the app's remaining opacity-dimmed text are on that
 * very screen, invisible only because the state they need was never reached.
 * `DraftCheck` is the clearest case: it is mounted in
 * `WorkspaceRightPanel` whenever the session is not an exam, and
 * `buildWritingInsights` returns an empty array at `wordCount === 0`, so the
 * panel returns `null` and never paints. A single word is the whole difference
 * between covered and uncovered.
 *
 * Long enough to trip more than one insight, so the panel has both a warning
 * and a positive tone in it rather than whichever one a two-word draft happens
 * to produce.
 */
export const typeAnswer = async (page: Page, text?: string): Promise<void> => {
  const editor = page.locator('textarea').first();
  await editor.waitFor({ state: 'visible', timeout: 20_000 });
  await editor.fill(
    text ??
      'A data packet travels from the application layer down through the ' +
        'transport layer, where it is segmented and given a port number. The ' +
        'network layer then adds addressing so routers can forward it. Each ' +
        'layer adds its own header, and the receiving host reverses the ' +
        'process on the way back up.'
  );
  // The metrics hook reads a debounced copy of the answer, so the panel
  // appears a beat after the last keystroke rather than with it.
  await expect(page.getByText('Draft check')).toBeVisible({ timeout: 20_000 });
};

/**
 * Expand a collapsed reference panel by its visible name.
 *
 * The workspace's panels are disclosure buttons that keep their content
 * mounted-but-shut, and a checker that walks text nodes cannot see a panel
 * whose content has never been opened — the same blind spot that kept the verb
 * ribbon out of this suite until `openVerbRibbon` existed. `SampleAnswersAccordion`
 * and `DraftCheck` both hold dimmed text behind their own toggle.
 *
 * Idempotent: already-open panels are left alone rather than shut.
 *
 * A PANEL THAT IS NOT THERE IS AN ERROR, NOT A SKIP. This used to `return`
 * quietly when the name matched nothing, and that quiet return cost the suite
 * a whole state: "Live Insights" was renamed to "Draft check" and the contrast
 * sweep went on passing while measuring one panel fewer — the exact failure
 * the light-theme spec's own header warns about, green partly by never having
 * seen the component. The `readings.length > 20` floor did not catch it either,
 * because it counts the whole page and one panel's handful of nodes does not
 * move it.
 */
export const openPanel = async (page: Page, name: RegExp): Promise<void> => {
  // DISCLOSURES ONLY, and that is the whole selector. `getByRole('button')`
  // matched by accessible name across the entire page and took `.first()` in
  // DOM order, which is not the same question as "which panel is this". Asking
  // for /syllabus terms/ found the question card's "Syllabus terms to weave
  // in" label — a button, earlier in the tree, and not a panel — and the helper
  // then waited for an `aria-expanded` it was never going to have.
  //
  // Requiring the attribute also waits out the resting case for free:
  // `DraftCheck` sits on a blank draft with no `aria-expanded` at all, because
  // there is nothing behind it yet, and only becomes a disclosure once the
  // debounced analysis gives it something to say.
  const toggle = page.locator('button[aria-expanded]').filter({ hasText: name }).first();
  await expect(
    toggle,
    `no OPEN-ABLE panel matching ${name} — it was renamed, it does not render in ` +
      `this state, or it is resting with nothing behind it`
  ).toHaveCount(1);

  if ((await toggle.getAttribute('aria-expanded')) === 'false') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // Same 500ms disclosure transition the ribbon uses; a reading taken
  // mid-animation is a reading of a half-height panel.
  await page.waitForTimeout(700);
};

/**
 * Unfold the syllabus navigator back out of its breadcrumb.
 *
 * Choosing a question folds it away, so every spec that opens a question has
 * been measuring the app with `PromptSelector` — 900 lines of it, and the
 * component holding two of the opacity-dimmed rows this suite exists to catch
 * — collapsed to nothing.
 */
export const expandNavigator = async (page: Page): Promise<void> => {
  const expand = page.getByRole('button', { name: /change|expand/i }).first();
  if (!(await expand.count())) return;
  await expand.click();
  await expect(page.locator('button[aria-haspopup="listbox"]').first()).toBeVisible({
    timeout: 15_000,
  });
  await page.waitForTimeout(700);
};

/**
 * The localStorage a copy keeps: who is signed in, what they have been offered, the question
 * they have open, and the version of the data (without it the app upgrades the data again and
 * downloads the course to do so). Nothing else, so a setting that one spec starts with
 * (`focus-arrangement` has two) or a width measured in one spec's window never reaches the next
 * test in the worker.
 */
const COPIED_KEYS = [
  'hsc-ai-auth-user-v2',
  'hsc-ai-evaluator-offered-shipped',
  'hsc-ai-evaluator-path',
  'hsc-ai-evaluator-version',
];

/** What the browser has stored for the app, as JSON: `COPIED_KEYS`, and every IndexedDB store. */
const readStorage = (page: Page): Promise<string> =>
  page.evaluate(async (copiedKeys) => {
    const done = <T>(request: IDBRequest<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const databases = [];
    for (const { name } of await indexedDB.databases()) {
      const db = await done(indexedDB.open(name!));
      const stores = [];
      for (const storeName of Array.from(db.objectStoreNames)) {
        const store = db.transaction(storeName, 'readonly').objectStore(storeName);
        const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
        stores.push({
          name: storeName,
          keyPath: store.keyPath,
          autoIncrement: store.autoIncrement,
          indexes: Array.from(store.indexNames, (indexName) => {
            const { name, keyPath, unique, multiEntry } = store.index(indexName);
            return { name, keyPath, unique, multiEntry };
          }),
          records: keys.map((key, i) => ({ key, value: values[i] })),
        });
      }
      databases.push({ name: name!, version: db.version, stores });
      db.close();
    }
    const local = Object.fromEntries(
      copiedKeys.flatMap((key) => {
        const value = localStorage.getItem(key);
        return value === null ? [] : [[key, value]];
      })
    );
    return JSON.stringify({ local, databases });
  }, COPIED_KEYS);

/** Puts back what `readStorage` read, on a page of the same origin where the app is not running. */
const writeStorage = (page: Page, saved: string): Promise<void> =>
  page.evaluate(async (json) => {
    type Saved = {
      local: Record<string, string>;
      databases: {
        name: string;
        version: number;
        stores: {
          name: string;
          keyPath: string | string[] | null;
          autoIncrement: boolean;
          indexes: {
            name: string;
            keyPath: string | string[];
            unique: boolean;
            multiEntry: boolean;
          }[];
          records: { key: IDBValidKey; value: unknown }[];
        }[];
      }[];
    };
    const { local, databases } = JSON.parse(json) as Saved;
    for (const [key, value] of Object.entries(local)) localStorage.setItem(key, value);
    for (const { name, version, stores } of databases) {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(name, version);
        open.onerror = () => reject(open.error);
        open.onupgradeneeded = () => {
          for (const { name: storeName, keyPath, autoIncrement, indexes, records } of stores) {
            const store = open.result.createObjectStore(storeName, { keyPath, autoIncrement });
            for (const index of indexes) store.createIndex(index.name, index.keyPath, index);
            // A store with a key path reads the key from the value and refuses another.
            for (const { key, value } of records) store.put(value, keyPath ? undefined : key);
          }
        };
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
      });
    }
  }, saved);

/** What the browser held once each account had a question open. A test worker has its own copy. */
const openedWorkspaces = new Map<MockAccount, string>();

/**
 * Sign in, clear the gates and open a question: the usual preamble.
 *
 * The first test in a worker to ask for an account walks the real screens. What the browser has
 * stored by then is kept, and each later test starts from a copy, as a student who comes back to
 * a question they left open does. The walk is seven seconds on Chromium and about twice that on
 * WebKit; the copy is under two. Every test still has its own empty browser, so nothing one
 * writes reaches the next.
 *
 * A spec about the walk itself, or one that needs something in place before the app first
 * starts, calls `signIn`, `clearOnboarding` and `openFirstQuestion` instead.
 */
export const openWorkspace = async (page: Page, account: MockAccount = 'user'): Promise<void> => {
  const saved = openedWorkspaces.get(account);
  if (saved) {
    await prepareApp(page);
    // A blank page on the app's origin: storage can only be written from there, and the app must
    // not be running while it is.
    await page.route('**/blank-for-tests', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Blank</title>' })
    );
    await page.goto('/blank-for-tests');
    await writeStorage(page, saved);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Writing Prompt/i })).toBeVisible({
      timeout: 60_000,
    });
    await settleVerbRibbon(page);
    return;
  }

  await signIn(page, account);
  await clearOnboarding(page);
  await openFirstQuestion(page);
  // The import is saved a moment after the question opens, and a copy without it is no use.
  await expect
    .poll(
      async () => {
        const storage = await readStorage(page);
        if (!storage.includes('"courses_data"')) return false;
        openedWorkspaces.set(account, storage);
        return true;
      },
      { message: 'the imported course was never saved', timeout: 30_000 }
    )
    .toBe(true);
};

/**
 * Open one of the admin/teacher tools. They used to sit on the header rail as
 * eight separate buttons; they now live behind a single overflow control, so
 * reaching one is two clicks and the first of them is the one worth waiting on.
 *
 * The wait belongs on the TRIGGER, not on the tool. On a Supabase run the
 * header renders before the profile query comes back, and until the role
 * resolves to admin or moderator there is no trigger in the DOM at all — a
 * click without this wait races the role and misses. Once the trigger is there
 * the panel is synchronous, so the tool itself needs no timeout of its own.
 *
 * `name` matches the tool's `aria-label`, which is still the full canonical
 * string ("Class Insights (where the cohort is struggling)"). Do not match on
 * visible text: the panel breaks each label over two lines, so the words are no
 * longer adjacent on screen even though the accessible name is unchanged.
 *
 * The panel is portalled to `document.body`, outside `<header>` — a locator
 * scoped to the header element will not find it.
 */
export const openHeaderTool = async (page: Page, name: RegExp): Promise<void> => {
  // `Admin tools` for a system admin, `Teaching tools` for a moderator; nothing
  // else in the header matches either word.
  const trigger = page.getByRole('button', { name: /(admin|teaching) tools/i });
  await expect(trigger).toBeVisible({ timeout: 30_000 });
  await trigger.click();
  await page.getByRole('button', { name }).click();
};

/**
 * Walk on until the selected question links at least one syllabus outcome.
 *
 * `openFirstQuestion` takes the first option at every level, and in the
 * bundled curriculum that can land on a question with no linked outcomes
 * — so `ReferenceMaterials`' "What's Assessed" panel, which renders only when
 * `linkedOutcomes.length > 0`, is simply not in the DOM.
 *
 * That mattered quietly for a long time: the contrast sweep's "reference
 * panels open" state asked for that panel, `openPanel` returned without
 * finding it, and the state went on passing while measuring only the panel
 * beside it. Nineteen questions in the bundled data do link outcomes; this
 * finds one.
 */
export const openQuestionWithOutcomes = async (page: Page): Promise<void> => {
  const marker = page.getByRole('button', { name: /Read before you write/i });
  const reopen = page.getByTitle(/Open the syllabus navigator/i);

  // The label is drawn only once the course's outcome list has loaded, and that
  // lags the first question by a second or two. Checking once, with no wait, and
  // then walking the whole syllabus is how a question that already links
  // outcomes was missed on a first run, so the label gets its moment first.
  const shown = (ms: number) =>
    marker
      .first()
      .waitFor({ state: 'visible', timeout: ms })
      .then(
        () => true,
        () => false
      );
  if (await shown(15_000)) return;

  for (let dotPoint = 1; dotPoint < 10; dotPoint += 1) {
    if (await marker.count()) return;

    await reopen.click({ timeout: 10_000 });
    await page.waitForTimeout(600);

    // The dot-point picker is the second-last combobox; the question is last.
    const pickers = page.locator('button[aria-haspopup="listbox"]');
    const dotPicker = pickers.nth((await pickers.count()) - 2);
    await dotPicker.scrollIntoViewIfNeeded();
    await dotPicker.click();

    const options = page.getByRole('option');
    await options.first().waitFor({ state: 'visible', timeout: 8_000 });
    if ((await options.count()) <= dotPoint) break;
    await options.nth(dotPoint).click();
    await page.waitForTimeout(700);

    // Choosing a dot point clears the question, so take its first.
    const questionPicker = page.locator('button[aria-haspopup="listbox"]').last();
    await questionPicker.click();
    const questions = page.getByRole('option');
    await questions.first().waitFor({ state: 'visible', timeout: 8_000 });
    await questions.first().click();
    if (await shown(3_000)) return;
  }

  await expect(
    marker,
    'no question in the bundled curriculum linked an outcome — the "What\'s Assessed" ' +
      'panel cannot be reached, so any state asking for it is measuring nothing'
  ).toHaveCount(1);
};
