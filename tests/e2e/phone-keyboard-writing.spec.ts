import { expect, test, type Page } from '@playwright/test';
import { openWorkspace } from './support/workspace';

/**
 * Writing a long answer on a phone with the on-screen keyboard up.
 *
 * A keyboard is simulated by shrinking the viewport: the page loses the height
 * the keyboard covers, which is what the visual viewport reports. Before the
 * fix the writing area fell to 58px on a 390x844 phone with the keyboard up and
 * to nothing at all on a 375x667 one. The writing area should now stay in view
 * above the keyboard, starting just under the app's header.
 */

const PARA =
  'The transport layer segments the application data and adds port numbers, so that each conversation can be matched at the receiving host. ';
const LONG = Array.from({ length: 9 }, (_, i) => `Point ${i + 1}. ${PARA}`).join('\n\n');

/** Height an iOS or Android keyboard covers on a phone in portrait, with its suggestion bar. */
const KEYBOARD_HEIGHT = 340;

interface Layout {
  pageHeight: number;
  headerBottom: number;
  bodyTop: number;
  bodyBottom: number;
  bodyScrollTop: number;
  /** The card's max height in px. Engines round it differently (WebKit gives 747.99994). */
  cardMaxHeight: number;
}

const layout = (page: Page): Promise<Layout> =>
  page.evaluate(() => {
    const ta = document.querySelector<HTMLTextAreaElement>('textarea[data-writing-response]');
    const body = ta?.closest<HTMLElement>('.overflow-y-auto') ?? null;
    const card = body?.closest<HTMLElement>('.clip-stable') ?? null;
    const header = document.querySelector<HTMLElement>('[data-app-header]');
    const b = body?.getBoundingClientRect();
    return {
      pageHeight: window.innerHeight,
      headerBottom: Math.round(header?.getBoundingClientRect().bottom ?? 0),
      bodyTop: Math.round(b?.top ?? 0),
      bodyBottom: Math.round(b?.bottom ?? 0),
      bodyScrollTop: Math.round(body?.scrollTop ?? 0),
      cardMaxHeight: card ? parseFloat(getComputedStyle(card).maxHeight) : NaN,
    };
  });

/** The part of the writing area that is above the keyboard and below the header. */
const visibleWritingHeight = (l: Layout): number =>
  Math.max(0, Math.min(l.bodyBottom, l.pageHeight) - Math.max(l.bodyTop, l.headerBottom));

test.describe('phone writing with the keyboard up', () => {
  test.skip(
    ({ browserName }) => browserName === 'firefox',
    'Playwright cannot emulate a phone in Firefox'
  );
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  test.setTimeout(150_000);

  test('keeps the writing area above the keyboard, under the header', async ({ page }) => {
    await openWorkspace(page);
    const editor = page.locator('textarea[data-writing-response]');
    await editor.click();
    await editor.fill(LONG);
    await page.keyboard.press('End');

    const without = await layout(page);
    expect(visibleWritingHeight(without)).toBeGreaterThanOrEqual(300);

    await page.setViewportSize({ width: 390, height: 844 - KEYBOARD_HEIGHT });
    await expect
      .poll(async () => visibleWritingHeight(await layout(page)), { timeout: 5_000 })
      .toBeGreaterThanOrEqual(300);

    const up = await layout(page);
    // The writing area starts just under the header, not down the question.
    expect(up.bodyTop - up.headerBottom).toBeLessThanOrEqual(12);
    // And the keyboard does not cover it.
    expect(up.bodyBottom).toBeLessThanOrEqual(up.pageHeight);

    // Typing on with the keyboard up keeps the caret's lines scrolled into the area.
    await page.keyboard.type(' More words typed with the keyboard up.', { delay: 5 });
    await expect
      .poll(async () => (await layout(page)).bodyScrollTop, { timeout: 5_000 })
      .toBeGreaterThan(up.bodyScrollTop);
    expect(visibleWritingHeight(await layout(page))).toBeGreaterThanOrEqual(300);
  });

  test('gives the card back its own height once the keyboard is down', async ({ page }) => {
    await openWorkspace(page);
    const editor = page.locator('textarea[data-writing-response]');
    await editor.click();
    await editor.fill(LONG);

    const before = await layout(page);
    expect(before.cardMaxHeight).toBeCloseTo(748, 0);

    // The card holds the height the page had, so the keyboard does not shrink it.
    await page.setViewportSize({ width: 390, height: 844 - KEYBOARD_HEIGHT });
    await expect
      .poll(async () => visibleWritingHeight(await layout(page)), { timeout: 5_000 })
      .toBeGreaterThanOrEqual(300);
    expect((await layout(page)).cardMaxHeight).toBeCloseTo(before.cardMaxHeight, 0);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(async () => (await layout(page)).cardMaxHeight, { timeout: 5_000 })
      .toBeCloseTo(before.cardMaxHeight, 0);
  });
});

test.describe('small phone with the keyboard up', () => {
  test.skip(
    ({ browserName }) => browserName === 'firefox',
    'Playwright cannot emulate a phone in Firefox'
  );
  test.use({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
  });
  test.setTimeout(150_000);

  test('never squeezes the writing area to nothing', async ({ page }) => {
    await openWorkspace(page);
    const editor = page.locator('textarea[data-writing-response]');
    await editor.click();
    await editor.fill(LONG);
    await page.keyboard.press('End');

    await page.setViewportSize({ width: 375, height: 667 - KEYBOARD_HEIGHT });
    await expect
      .poll(async () => visibleWritingHeight(await layout(page)), { timeout: 5_000 })
      .toBeGreaterThanOrEqual(150);
  });
});

test.describe('desktop window', () => {
  // `hasTouch` off as well: the phone projects turn it on, and a touch screen gets
  // the phone's held height, not the window's. Desktop projects have it off already.
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: false });
  test.setTimeout(150_000);

  test('a mouse-driven window still sizes the card to the window', async ({ page }) => {
    await openWorkspace(page);
    await page.setViewportSize({ width: 1024, height: 500 });
    // Stops at the window less the header: max(300, 500 - 96) = 404.
    await expect
      .poll(async () => (await layout(page)).cardMaxHeight, { timeout: 5_000 })
      .toBeCloseTo(404, 0);
  });
});
