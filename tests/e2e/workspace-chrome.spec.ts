import { test, expect, Page } from '@playwright/test';
import { openWorkspace, openQuestionWithOutcomes, EVALUATE_BUTTON } from './support/workspace';

/**
 * The two workspace cards read as a pair, and stay that way.
 *
 * This one has come back from user testing three times: "Writing Prompt" and
 * "Written Response" drifting a few pixels apart, the headers ballooning with
 * empty space, the chrome disagreeing across the gap. Each round it was
 * verified by hand at one window size and the measurement thrown away — which
 * is exactly why it kept coming back. Every invariant that was checked by hand
 * is checked here instead, at three widths, so the next change to either
 * header has to keep the promise or fail.
 *
 * Geometry, not classes: the unit tests already assert both headers are built
 * from the same constants (workspacePanelChrome). What only a browser can say
 * is where the pixels actually land once flexbox, wrapping and the cross-card
 * height sync have had their say.
 */

/** Both headers' geometry, and the bar docked in each bottom-right corner. */
const chrome = (page: Page) =>
  page.evaluate(() => {
    const heading = (text: string) =>
      Array.from(document.querySelectorAll('h2, h3')).find((h) => h.textContent?.includes(text));
    const round = (n: number) => Math.round(n);

    const read = (text: string) => {
      const h3 = heading(text);
      const header = h3?.closest('[class*="rounded-t-"]') as HTMLElement | null;
      if (!h3 || !header) return null;
      // The bar docked in the corner: stat pills on the question, writing tools
      // on the response. Marked `data-card-bar` because the question card's corner
      // holds a second thing now (the reading size, above the bar), so "the
      // first child of the corner" is no longer the bar.
      const bar = header.querySelector('[data-card-bar]') as HTMLElement | null;
      return {
        headerHeight: round(header.getBoundingClientRect().height),
        headingTop: round(h3.getBoundingClientRect().top),
        barTop: bar ? round(bar.getBoundingClientRect().top) : null,
        barHeight: bar ? round(bar.getBoundingClientRect().height) : null,
      };
    };

    return { prompt: read('Writing Prompt'), response: read('Written Response') };
  });

type Chrome = Awaited<ReturnType<typeof chrome>>;

/** The next animation frame, on the page's own clock. */
const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

/** Two frames: the first runs the layout, the second lands whatever it scheduled. */
const twoFrames = (page: Page) =>
  page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
  );

/**
 * Waits until the CSS transitions a resize has started have finished, so a
 * measurement reads where they end rather than where they begin.
 *
 * A fixed sleep was the wrong tool. A transition runs on the engine's own clock,
 * and on a loaded WebKit runner that clock can trail the wall clock by more than
 * the sleep, so a chip that is 44px at the end of its `transition-all` was read
 * at 36px, its start value. Waiting on the transitions themselves is exact at any
 * speed. Infinite animations (spinners, pulses) never finish, so they are left
 * out of the wait rather than holding it open.
 *
 * Scroll-driven animations are left out too. Their progress is the scroll position,
 * not the clock, so their `finished` promise waits on a scroll that may never come:
 * the verb ribbon's tier cards scale by position on desktop (`ribbon-tier-slot`).
 * Only animations on the document timeline are waited for.
 */
const settleTransitions = (page: Page) =>
  page.evaluate(async () => {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.timeline instanceof DocumentTimeline)
        .filter((a) => Number(a.effect?.getComputedTiming().endTime) !== Infinity)
        .map((a) => a.finished.catch(() => undefined))
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });

/**
 * Both headers' geometry once the cross-card height sync has settled.
 *
 * The sync measures each header in an animation frame and writes the taller one
 * back a render later, so a read taken straight after a resize can catch the
 * pair before they have met. A fixed wait guessed how long that takes, and a
 * slow runner takes longer than any guess. Instead the headers are read, a frame
 * is let pass, and they are read again: the pair is accepted only once the two
 * reads agree, both headers are within the test's 1px tolerance of each other,
 * and the poll gives up after 15 seconds rather than hanging.
 */
const settledChrome = async (page: Page): Promise<Chrome> => {
  let latest: Chrome = await chrome(page);
  await expect
    .poll(
      async () => {
        await nextFrame(page);
        const previous = latest;
        latest = await chrome(page);
        // A missing header is reported by the assertions that follow, with its name.
        if (!latest.prompt || !latest.response) return true;
        const stable =
          previous.prompt?.headerHeight === latest.prompt.headerHeight &&
          previous.response?.headerHeight === latest.response.headerHeight;
        return stable && Math.abs(latest.prompt.headerHeight - latest.response.headerHeight) <= 1;
      },
      {
        message: 'the two headers did not settle to a matched height',
        timeout: 15_000,
        intervals: [100, 250, 500],
      }
    )
    .toBe(true);
  return latest;
};

/**
 * How tall a header may be before it is carrying empty space again. The headers
 * measure 94px at 1280-1440 (the spacing was opened up from 78px because they read
 * as cramped); the ceiling leaves 4px for fractional layout above that.
 */
const HEADER_CEILING = 98;

test.describe('workspace card chrome', () => {
  test.describe.configure({ timeout: 120_000 });

  // The mobile projects stack the cards and suppress the cross-card sync
  // entirely, which is a different contract — see the single-column test.
  test.skip(({ isMobile }) => !!isMobile, 'the pair is only a pair side by side');

  test('the two headers stay a matched pair at every width', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openWorkspace(page);

    // 1600: comfortable. 1440: the width a 15" laptop actually runs at. 1280:
    // the two-column breakpoint itself, where the question card is narrowest
    // and its header has least room before it wraps.
    //
    // 1440 and 1439, and 1360 and 1359, are the two sides of the heading's two steps (see
    // CARD_HEADER_TITLE): above it the heading takes 28px, below it 24px,
    // because 28px is where the response card's corner bar stops fitting
    // beside the heading and drops to its own line — while the question
    // card's, being narrower, stays up. That is exactly the 44px split this
    // test caught when the step was first set at `sm`, so both sides of it
    // are measured rather than the safe one alone.
    for (const width of [1600, 1440, 1439, 1360, 1359, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      // Polled until the height sync has settled, not waited out: see settledChrome.
      const { prompt, response } = await settledChrome(page);
      const at = `at ${width}px`;

      expect(prompt, `question card header missing ${at}`).not.toBeNull();
      expect(response, `writing card header missing ${at}`).not.toBeNull();
      if (!prompt || !response) continue;

      // The headings sit on the same line. This is the one that keeps coming
      // back, and 1px of tolerance is for fractional layout, not for drift.
      expect(
        Math.abs(prompt.headingTop - response.headingTop),
        `headings level ${at}`
      ).toBeLessThanOrEqual(1);

      // The bar docked in each bottom-right corner is the pair's clearest
      // signal: same line, same height, across the gap.
      expect(prompt.barTop, `question card has a corner bar ${at}`).not.toBeNull();
      expect(response.barTop, `writing card has a corner bar ${at}`).not.toBeNull();
      expect(
        Math.abs((prompt.barTop ?? 0) - (response.barTop ?? 0)),
        `corner bars level ${at}`
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs((prompt.barHeight ?? 0) - (response.barHeight ?? 0)),
        `corner bars same height ${at}`
      ).toBeLessThanOrEqual(1);

      // Same height as each other, and neither carrying a slab of empty
      // colour. 129px was the state user testing reported as "lots of empty
      // space"; the rebuilt headers measure 94.
      expect(
        Math.abs(prompt.headerHeight - response.headerHeight),
        `headers same height ${at}`
      ).toBeLessThanOrEqual(1);
      expect(prompt.headerHeight, `question header not generous ${at}`).toBeLessThanOrEqual(
        HEADER_CEILING
      );
      expect(response.headerHeight, `writing header not generous ${at}`).toBeLessThanOrEqual(
        HEADER_CEILING
      );
    }
  });

  /**
   * The attempts used to sit in a bar above the writing card, which pushed that
   * card's header below the question card's and broke the pair. They now live in
   * the writing header's own line, and the Try again guidance opens beneath it,
   * so the pair has to stay level once a response is marked and once Try again
   * is open. Both are checked here, at two widths, against a marked attempt.
   */
  test('a marked attempt and its Try again guidance leave the headers level', async ({ page }) => {
    const MARKED = {
      overallMark: 1,
      overallBand: 2,
      overallFeedback: 'A start that stops short of detail.',
      quickTip: 'Say what each purpose does.',
      strengths: ['A clear opening.'],
      improvements: ['Name a purpose and say why it matters.'],
      criteria: [{ criterion: 'Accuracy', mark: 1, maxMark: 2, feedback: 'Partly correct.' }],
    };
    await page.route('**/api/gemini', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          text: JSON.stringify(MARKED),
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { totalTokenCount: 120 },
        }),
      })
    );
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openWorkspace(page);
    await page
      .locator('textarea')
      .first()
      .fill(
        'DNA replication begins when the double helix unwinds. Each strand then acts as a ' +
          'template, and complementary bases are added along it to build two identical molecules.'
      );
    await page.getByRole('button', { name: EVALUATE_BUTTON }).click();
    await expect(page.getByText(MARKED.overallFeedback)).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');

    // The attempt chip is on the writing header's line, and Try again beside it.
    const tryAgain = page.getByRole('button', { name: 'Try again', exact: true });
    await expect(tryAgain).toBeVisible();

    const expectPairLevel = async (at: string) => {
      const { prompt, response } = await settledChrome(page);
      expect(prompt, `question card header missing ${at}`).not.toBeNull();
      expect(response, `writing card header missing ${at}`).not.toBeNull();
      if (!prompt || !response) return;
      expect(
        Math.abs(prompt.headingTop - response.headingTop),
        `headings level ${at}`
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(prompt.headerHeight - response.headerHeight),
        `headers same height ${at}`
      ).toBeLessThanOrEqual(1);
      expect(response.headerHeight, `writing header not generous ${at}`).toBeLessThanOrEqual(
        HEADER_CEILING
      );
      expect(
        Math.abs((prompt.barTop ?? 0) - (response.barTop ?? 0)),
        `corner bars level ${at}`
      ).toBeLessThanOrEqual(1);
    };

    for (const width of [1600, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      await expectPairLevel(`after an attempt at ${width}px`);
    }

    await tryAgain.click();
    await expect(page.getByRole('heading', { name: /Attempt 2: aim for/ })).toBeVisible();
    for (const width of [1600, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      await expectPairLevel(`with Try again open at ${width}px`);
    }
  });

  /**
   * A visit to phone width used to leave both headers 34px too tall after
   * returning to a desktop window. The header's row stretched to the synced
   * minimum from the phone's taller header, and that stretch was measured back
   * as the header's own height, so it could never come down. Each card's
   * natural height is checked here after the round trip.
   */
  test('the headers come back to their desktop height after a visit to phone width', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openWorkspace(page);
    const before = await settledChrome(page);
    expect(before.response?.headerHeight, 'writing header before the visit').toBeLessThanOrEqual(
      HEADER_CEILING
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await twoFrames(page);
    await page.setViewportSize({ width: 1600, height: 1000 });

    const after = await settledChrome(page);
    expect(after.prompt?.headerHeight, 'question header after the visit').toBeLessThanOrEqual(
      HEADER_CEILING
    );
    expect(after.response?.headerHeight, 'writing header after the visit').toBeLessThanOrEqual(
      HEADER_CEILING
    );
    expect(
      Math.abs((after.prompt?.headingTop ?? 0) - (after.response?.headingTop ?? 0)),
      'headings level after the visit'
    ).toBeLessThanOrEqual(1);
  });

  /**
   * Zooming shrinks the viewport in CSS pixels, which is the case that broke
   * every previous fix: the offset between the two headings moved with the
   * zoom level, because each was centred against a different content height.
   */
  test('zooming in keeps the headings level, then drops to one column', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openWorkspace(page);

    // 110% and 125% of a 1600px window, still above the 1280 breakpoint.
    for (const width of [1454, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.waitForTimeout(700);
      const { prompt, response } = await chrome(page);
      expect(prompt && response).toBeTruthy();
      expect(Math.abs((prompt?.headingTop ?? 0) - (response?.headingTop ?? 0))).toBeLessThanOrEqual(
        1
      );
    }

    // Past the breakpoint the cards stack, and the pair stops being a pair:
    // the writing card sits below the question rather than beside it.
    // Polled, because WebKit on a loaded runner can take longer than a fixed wait to restack.
    await page.setViewportSize({ width: 1150, height: 1000 });
    await expect
      .poll(
        async () => {
          const { prompt, response } = await chrome(page);
          return prompt && response ? response.headingTop - prompt.headingTop : 0;
        },
        { timeout: 15_000 }
      )
      .toBeGreaterThan(100);
  });

  /**
   * The question card's footer used to be one nowrap row with a scrolling chip
   * strip in the middle. In two columns the card is ~490px, the strip was left a
   * few pixels, and the second outcome chip was clipped to "S…" with no
   * scrollbar. The chips wrap now, and the reading size left for the heading's
   * corner. Geometry again, because only a browser can say where a wrapped chip
   * lands.
   */
  test('the question footer never clips a chip, and the reading size has its own corner', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openWorkspace(page);
    await openQuestionWithOutcomes(page);

    // 1600 and 1440 and 1280 are the two-column widths (1280 is the card at its
    // narrowest); 1024 is the single column; 390 is a phone.
    //
    // Each width waits for the transitions that resize starts to finish before it
    // measures (settleTransitions), rather than for a fixed time. The chip's min-height
    // changes at the phone breakpoint and animates there, and a read taken mid-way
    // saw its 36px start value and failed the 44px requirement on a slow runner.
    for (const width of [1600, 1440, 1280, 1024, 820, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await settleTransitions(page);

      const m = await page.evaluate(() => {
        const h3 = Array.from(document.querySelectorAll('h2, h3')).find((h) =>
          h.textContent?.includes('Writing Prompt')
        ) as HTMLElement;
        const card = h3.closest('[class*="rounded-surface"]') as HTMLElement;
        const header = h3.closest('[class*="rounded-t-"]') as HTMLElement;
        const footer = card.querySelector('[class*="rounded-b-"]') as HTMLElement;
        const box = (el: Element) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, h: r.height };
        };
        const zoom = header.querySelector('[role="group"][aria-label="Reading size"]')!;
        const bar = header.querySelector('[data-card-bar]')!;
        const verbChip = header.querySelector('button[aria-label^="Open the command verb guide"]');
        // The "Syllabus outcome(s)" caption, if it is drawn at this width.
        const caption = footer.querySelector('.outcome-caption') as HTMLElement | null;
        const buttons = Array.from(footer.querySelectorAll('button'));
        return {
          card: box(card),
          header: box(header),
          zoom: box(zoom),
          bar: box(bar),
          heading: box(h3),
          verbChip: verbChip ? box(verbChip) : null,
          caption: caption && getComputedStyle(caption).display !== 'none' ? box(caption) : null,
          zoomButtons: Array.from(zoom.querySelectorAll('button')).map((b) => box(b).h),
          footerButtons: buttons.map((b) => ({
            name: b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '',
            ...box(b),
            // Text that overflows its own box is text cut off.
            clipped: b.scrollWidth > b.clientWidth + 1,
          })),
          // Nothing in the footer is a scroller, so nothing in it can be hidden.
          // A label kept for screen readers only (sr-only, such as "Syllabus outcome"
          // on a phone) is clipped to 1px on purpose, so a box that small is not a
          // scroller and is left out. Its text is not cut off on screen.
          footerScrolls: [footer, ...Array.from(footer.querySelectorAll('*'))].some(
            (el) =>
              el.scrollWidth > el.clientWidth + 1 &&
              /(auto|scroll|hidden)/.test(getComputedStyle(el).overflowX) &&
              el.clientWidth > 2
          ),
        };
      });
      const at = `at ${width}px`;
      const overlaps = (
        a: { left: number; right: number; top: number; bottom: number },
        b: typeof a
      ) =>
        a.left < b.right - 1 &&
        a.right > b.left + 1 &&
        a.top < b.bottom - 1 &&
        a.bottom > b.top + 1;

      // Every chip is whole and inside the card.
      expect(m.footerButtons.length, `footer has chips ${at}`).toBeGreaterThanOrEqual(3);
      for (const b of m.footerButtons) {
        expect(b.left, `${b.name} inside the card's left edge ${at}`).toBeGreaterThanOrEqual(
          m.card.left
        );
        expect(b.right, `${b.name} inside the card's right edge ${at}`).toBeLessThanOrEqual(
          m.card.right
        );
        expect(b.clipped, `${b.name} text not cut off ${at}`).toBe(false);
      }
      expect(m.footerScrolls, `no hidden overflow in the footer ${at}`).toBe(false);
      if (width < 400) {
        // On a phone the chips take a line of their own, with room for their
        // caption, so a lone code is never left unexplained.
        expect(m.caption, `"Syllabus outcome" caption shown ${at}`).not.toBeNull();
        expect(m.caption!.left, `caption inside the card ${at}`).toBeGreaterThanOrEqual(
          m.card.left
        );
      }

      // The reading size is in the heading's top-right corner: inside the header,
      // against its right edge, above the stat bar, clear of the title and verb.
      expect(m.zoom.top, `reading size inside the header ${at}`).toBeGreaterThanOrEqual(
        m.header.top
      );
      expect(m.zoom.bottom).toBeLessThanOrEqual(m.header.bottom);
      expect(overlaps(m.zoom, m.bar), `reading size clear of the stat bar ${at}`).toBe(false);
      expect(overlaps(m.zoom, m.heading), `reading size clear of the title ${at}`).toBe(false);
      if (m.verbChip) {
        expect(overlaps(m.zoom, m.verbChip), `reading size clear of the verb ${at}`).toBe(false);
      }
      if (width >= 640) {
        // Above the bar and level with its right edge, in the corner.
        expect(m.zoom.bottom, `reading size above the bar ${at}`).toBeLessThanOrEqual(m.bar.top);
        expect(Math.abs(m.zoom.right - m.bar.right)).toBeLessThanOrEqual(1);
      } else {
        // A phone's touch targets are 44px: the reading size's buttons and the
        // footer's own.
        for (const h of m.zoomButtons) expect(h).toBeGreaterThanOrEqual(44);
        for (const b of m.footerButtons)
          expect(b.h, `${b.name} 44px ${at}`).toBeGreaterThanOrEqual(44);
      }
    }

    // Move from the brief back to the same draft and open its checklist, even
    // when tablet layout has put the editor below the question.
    await page.setViewportSize({ width: 820, height: 1024 });
    const draft = page.getByLabel('Your response', { exact: true });
    const text = 'This response should survive a trip to the syllabus guidance.';
    await draft.fill(text);
    await page.getByRole('button', { name: /Read before you write/i }).click();
    await page.getByRole('button', { name: 'Go to my response' }).click();
    await expect(draft).toBeFocused({ timeout: 10000 });
    await expect(draft).toHaveValue(text);
    await page.getByRole('button', { name: 'Draft readiness, open writing checks' }).click();
    const checks = page.getByRole('button', { name: /Draft check/i });
    await expect(checks).toHaveAttribute('aria-expanded', 'true');
    await expect(checks).toBeFocused();
  });

  /**
   * The floor under a one-line question. It exists so a short question still
   * leaves somewhere to write; set too high it holds the pair in a card far
   * taller than anything in it — which is what 620 was doing once the chrome
   * shrank. The empty writing surface must also not scroll: a scrollbar with
   * nothing to scroll to is the failure the floor guards against.
   *
   * The ceiling is 600 (it was 520, over a measured 517). The prompt card's footer
   * is two rows now, the actions and then the outcome chips in an even grid, which
   * costs a question with an outcome 33px, for a footer that no longer strands the
   * flag or leaves a ragged right edge. Which question opens first also depends on
   * the order the course library lands (measured here: 526 to 578 across the
   * questions that can be first), so the margin has to cover the longest of them.
   * 600 is still under the 620 that was the complaint.
   */
  // On a phone the question's verb, marks and band share one line under the title,
  // and the writing card's verb shares one with "How to answer". Both were laid out
  // in grid cells that could meet: "IDENTIFY" ran under the marks bar and under the
  // button at 320px, and "CRITICALLY EVALUATE" under the bar at 390px. Every control
  // in those lines must stay clear of the others, whatever the verb.
  for (const width of [320, 360, 390]) {
    test(`a phone's header lines never overlap at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openWorkspace(page);
      await page.waitForTimeout(700);

      const m = await page.evaluate(() => {
        const box = (el: Element | Range) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width };
        };
        const h3 = Array.from(document.querySelectorAll('h2, h3')).find((h) =>
          h.textContent?.includes('Writing Prompt')
        ) as HTMLElement;
        const header = h3.closest('[class*="rounded-t-"]') as HTMLElement;
        const verb = header.querySelector('button[aria-label^="Open the command verb guide"]')!;
        const meta = verb.parentElement!;
        // Everything drawn on the verb's line, the heading, the reading size and the
        // stat bar (hidden on a phone, where its stats are on the verb's line).
        const pieces = [
          ...Array.from(meta.children),
          h3,
          header.querySelector('[role="group"][aria-label="Reading size"]')!,
          header.querySelector('[data-card-bar]')!,
        ]
          .map((el) => ({ name: (el.textContent ?? '').trim(), ...box(el) }))
          .filter((b) => b.w > 0);
        const how = Array.from(document.querySelectorAll('button')).find(
          (b) => b.getAttribute('aria-controls') && /How to answer/.test(b.textContent ?? '')
        )!;
        // The verb's TEXT, not its box: the box is its grid column's width, and the
        // word ran out of it and under the button without the box moving.
        const range = document.createRange();
        range.selectNodeContents(how.parentElement!.querySelector('span.t-label')!);
        return { header: box(header), pieces, how: box(how), term: box(range) };
      });
      const at = `at ${width}px`;
      const overlaps = (
        a: { left: number; right: number; top: number; bottom: number },
        b: typeof a
      ) =>
        a.left < b.right - 1 &&
        a.right > b.left + 1 &&
        a.top < b.bottom - 1 &&
        a.bottom > b.top + 1;

      for (let i = 0; i < m.pieces.length; i += 1) {
        const a = m.pieces[i];
        expect(a.right, `${a.name} inside the header ${at}`).toBeLessThanOrEqual(m.header.right);
        for (const b of m.pieces.slice(i + 1)) {
          expect(overlaps(a, b), `${a.name} clear of ${b.name} ${at}`).toBe(false);
        }
      }
      expect(overlaps(m.term, m.how), `the verb clear of How to answer ${at}`).toBe(false);
    });
  }

  test('a one-line question does not open a screenful of empty card', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openWorkspace(page);
    await page.waitForTimeout(900);

    const card = await page.evaluate(() => {
      const h3 = Array.from(document.querySelectorAll('h2, h3')).find((h) =>
        h.textContent?.includes('Written Response')
      );
      // The card shell's radius token (DesignSpec §3). It was written here as
      // the literal `rounded-[32px]` until that value was given a role name.
      const box = h3?.closest('[class*="rounded-surface"]') as HTMLElement | null;
      const body = box?.querySelector('[class*="overflow-y-auto"]') as HTMLElement | null;
      return {
        height: box ? Math.round(box.getBoundingClientRect().height) : null,
        scrolls: body ? body.scrollHeight > body.clientHeight + 1 : null,
      };
    });

    expect(card.height).not.toBeNull();
    expect(card.height!).toBeLessThanOrEqual(600);
    expect(card.scrolls, 'an empty writing surface must not scroll').toBe(false);
  });

  /**
   * Dragging the window's bottom edge up past the question. Below the height
   * where the question fits, both cards are held at a cap taken from the
   * window. The cap used to reach them through a resize listener and an
   * effect, two renders after the resize, so every step of the drag painted
   * the pair at the previous step's height before correcting it: the bottom of
   * the cards shuddered against the bottom of the window. The first layout
   * after a resize must already be the final one.
   */
  test('the pair follows a window drag in the same frame once it reaches the cap', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openWorkspace(page);
    await page.waitForTimeout(900);

    const heights = () =>
      page.evaluate(async () => {
        const card = (text: string) => {
          const h3 = Array.from(document.querySelectorAll('h2, h3')).find((h) =>
            h.textContent?.includes(text)
          );
          const box = h3?.closest('[class*="rounded-surface"]') as HTMLElement | null;
          return box ? Math.round(box.getBoundingClientRect().height) : null;
        };
        const read = () => ({ prompt: card('Writing Prompt'), response: card('Written Response') });
        const first = read();
        for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
        return { first, settled: read() };
      });

    const open = await heights();
    expect(open.settled.prompt).not.toBeNull();
    // "Reaches the cap" means the window is short enough that the question's own
    // height no longer fits: the cap is the window less VIEWPORT_RESERVE (296px),
    // floored at MIN_CARD_HEIGHT (430px). So the cap takes over at the question's
    // natural height plus 296px. That height is measured here, not assumed: it
    // varies from run to run with the question's wrapping (523px, 517px, 609px
    // have all been seen). The drag starts one 16px step above the crossing, where
    // the question is still at its natural height, and goes down in 16px steps,
    // through the cap, to 640px. Steps are 16px, not 8: each one is a resize plus
    // four frames, and the property checked at each (the first frame is already
    // final) does not depend on the step size, so the wall time on a slow engine is
    // halved without weakening what is proved.
    const VIEWPORT_RESERVE = 296;
    const start = open.settled.prompt! + VIEWPORT_RESERVE + 16;
    const questionHeights: number[] = [];
    for (let h = start; h >= 640; h -= 16) {
      await page.setViewportSize({ width: 1440, height: h });
      const { first, settled } = await heights();
      expect(first, `the first frame is the final one at ${h}px`).toEqual(settled);
      expect(settled.response, `the writing area matches the question at ${h}px`).toBe(
        settled.prompt
      );
      questionHeights.push(settled.prompt!);
    }
    // The range really does cross the cap: its first step is uncapped, and a later
    // one is held below the question's natural height.
    expect(questionHeights[0], 'the drag starts above the cap').toBe(open.settled.prompt);
    expect(Math.min(...questionHeights), 'the question is held at the cap').toBeLessThan(
      open.settled.prompt!
    );
  });

  /**
   * The cap exists so the pair ends on screen: the Evaluate button sits in the
   * writing card's foot. It left room for the header and breadcrumb but not the
   * verb ribbon added above the cards since, so the foot ran about 90px below
   * the window, Evaluate with it.
   */
  test('the pair ends on screen on a laptop-height window', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 760 });
    await openWorkspace(page);
    await page.waitForTimeout(900);
    await page.evaluate(() => window.scrollTo(0, 0));

    const bottoms = () =>
      page.evaluate(() =>
        ['Writing Prompt', 'Written Response'].map((text) => {
          const h3 = Array.from(document.querySelectorAll('h2, h3')).find((h) =>
            h.textContent?.includes(text)
          );
          const box = h3?.closest('[class*="rounded-surface"]') as HTMLElement | null;
          return box ? Math.round(box.getBoundingClientRect().bottom) : null;
        })
      );
    for (const bottom of await bottoms()) expect(bottom).not.toBeNull();
    // Polled: on a slow runner the cards can still be a few pixels short of where they settle.
    await expect
      .poll(async () => Math.max(...(await bottoms()).map((bottom) => bottom ?? Infinity)), {
        message: 'the cards end inside the window',
        timeout: 15_000,
      })
      .toBeLessThanOrEqual(760);
  });

  /**
   * Starting a line at the bottom of a scrolling writing card. The textarea
   * grows in the commit that carries the new line, and the caret-follow scroll
   * has to land in that same commit: queued for the next frame, the grown text
   * painted first, and the caret jumped down and back a line each time. Sampled
   * once per animation frame, every frame where the text grew and the body is
   * scrolling must also be one where the body moved.
   */
  test('a new line at the bottom of the writing area is in view in the frame it appears', async ({
    page,
  }) => {
    type CaretSample = { height: number; scrollTop: number; scrolls: boolean; gutter: number };

    await page.setViewportSize({ width: 1440, height: 700 });
    await openWorkspace(page);
    await page.waitForTimeout(900);

    await page.locator('textarea').first().click();

    // Installed before the first keystroke so the frames before the body
    // starts to scroll are sampled too.
    const installed = await page.evaluate(() => {
      const card = Array.from(document.querySelectorAll('h2, h3'))
        .find((h) => h.textContent?.includes('Written Response'))
        ?.closest('[class*="rounded-surface"]') as HTMLElement | null;
      const body = card?.querySelector('[class*="overflow-y-auto"]') as HTMLElement | null;
      const area = card?.querySelector('textarea') as HTMLTextAreaElement | null;
      if (!body || !area || !body.contains(area)) return false;

      const samples: CaretSample[] = [];
      let running = true;
      const sample = () => {
        if (!running) return;
        samples.push({
          height: area.getBoundingClientRect().height,
          scrollTop: body.scrollTop,
          scrolls: body.scrollHeight > body.clientHeight + 1,
          // Zero under Playwright's hidden scrollbars; the assertion below
          // still holds for a classic bar, where it must not change.
          gutter: body.offsetWidth - body.clientWidth,
        });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      // Read without stopping, so the typing below can watch the count grow. Stopped
      // separately, once the typing is done.
      const hook = window as unknown as {
        __caretSamples: () => CaretSample[];
        __stopCaretSampling: () => void;
      };
      hook.__caretSamples = () => samples;
      hook.__stopCaretSampling = () => {
        running = false;
      };
      return true;
    });
    expect(installed, 'the writing body holds the textarea').toBe(true);

    // Lines are typed until the body has scrolled and five frames have shown the
    // text growing inside it. A fixed count of fourteen was tuned to a fast engine:
    // on a loaded WebKit runner, consecutive Enter presses can share a frame, so
    // fewer growth frames are sampled and the assertion below failed on timing. Here each
    // line is followed by two frames of its own, and the count is read back from
    // the samples so far. Thirty lines is the ceiling; the assertion below still
    // fails if the ceiling is reached first, so a stuck area cannot pass.
    const samplesSoFar = () =>
      page.evaluate(() =>
        (window as unknown as { __caretSamples: () => CaretSample[] }).__caretSamples()
      );
    const countGrowthFrames = (samples: CaretSample[]) => {
      let count = 0;
      for (let i = 1; i < samples.length; i++) {
        if (samples[i].height > samples[i - 1].height + 1 && samples[i].scrolls) count++;
      }
      return count;
    };
    for (let line = 1; line <= 30; line++) {
      if (countGrowthFrames(await samplesSoFar()) >= 5) break;
      await page.keyboard.type(`Line ${line}`);
      await page.keyboard.press('Enter');
      await twoFrames(page);
    }
    const samples: CaretSample[] = await page.evaluate(() => {
      (window as unknown as { __stopCaretSampling: () => void }).__stopCaretSampling();
      return (window as unknown as { __caretSamples: () => CaretSample[] }).__caretSamples();
    });

    let growthWhileScrolling = 0;
    for (let i = 1; i < samples.length; i++) {
      const prev = samples[i - 1];
      const cur = samples[i];
      if (cur.height > prev.height + 1 && cur.scrolls) {
        growthWhileScrolling++;
        expect(
          cur.scrollTop,
          `frame ${i}: the text grew to ${Math.round(cur.height)}px and the body had not followed`
        ).not.toBe(prev.scrollTop);
      }
    }
    expect(growthWhileScrolling, 'the test reached lines added while scrolling').toBeGreaterThan(4);

    // The gutter is reserved before the first overflow, so the width the text
    // wraps to is the same before the body scrolls and after.
    const scrolledFrames = samples.filter((s) => s.scrolls);
    const unscrolledFrames = samples.filter((s) => !s.scrolls);
    expect(scrolledFrames.length, 'the body did start to scroll').toBeGreaterThan(0);
    expect(unscrolledFrames.length, 'the body was not scrolling before it did').toBeGreaterThan(0);
    const gutterBefore = unscrolledFrames[0].gutter;
    for (const s of scrolledFrames) {
      expect(s.gutter, 'the text width does not change when the body starts to scroll').toBe(
        gutterBefore
      );
    }
  });

  /**
   * The background drifts, but holds where it is while the response has focus, and carries on
   * from there. It is drawn again for every frame, which without a graphics chip is a processor
   * core for as long as it moves.
   */
  test('the drifting background holds still while the student writes', async ({ page }) => {
    await openWorkspace(page);
    // `signIn` holds the background still for every other spec. This one is about it.
    await page.evaluate(() => {
      for (const style of document.querySelectorAll('style'))
        if (style.textContent?.startsWith('.aurora *')) style.remove();
    });
    const places = () =>
      page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => a instanceof CSSAnimation && a.animationName.startsWith('aurora-drift'))
          .map((a) => Number(a.currentTime))
      );
    /** How far each orb's animation moves on over half a second, in ms. */
    const drift = async () => {
      const before = await places();
      await page.waitForTimeout(500);
      return (await places()).map((at, i) => at - before[i]);
    };
    // Polled, all three. A pause or a start takes hold at the browser's next frame, and WebKit
    // on a CI runner can take longer than the half second to draw one.
    const isMoving = () =>
      expect.poll(async () => Math.min(...(await drift())), { timeout: 20_000 }).toBeGreaterThan(0);
    const isHeld = () =>
      expect
        .poll(async () => Math.max(...(await drift()).map(Math.abs)), { timeout: 20_000 })
        .toBe(0);

    expect((await places()).length).toBeGreaterThanOrEqual(4);
    await isMoving();

    const area = page.locator('textarea[data-writing-response]');
    await area.focus();
    await page.keyboard.type('Words');
    await isHeld();
    const held = await places();
    await isHeld();

    const stopped = Date.now();
    await area.blur();
    await isMoving();
    // On from where it was held, not from where it would have been: no further than the time
    // since writing stopped. It was held for longer than the tenth of a second allowed here.
    const moved = (await places()).map((at, i) => at - held[i]);
    expect(Math.min(...moved)).toBeGreaterThan(0);
    expect(Math.max(...moved)).toBeLessThanOrEqual(Date.now() - stopped + 100);
  });

  /**
   * Moving the caret through a response longer than the card. The line is read from the layer
   * that sizes the writing area, so this pins the reading against where the letters really are,
   * at the start, on a wrapped line in the middle and at the end.
   */
  test('the caret stays in view as it moves through a long response', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await openWorkspace(page);
    await page.waitForTimeout(900);
    const area = page.locator('textarea[data-writing-response]');
    await area.click();

    const line =
      'The scientist weighs the evidence for each claim, then explains why the second study is the stronger of the two. ';
    const text = `${line.repeat(3).trim()}\n\n`.repeat(8);
    await area.evaluate((el: HTMLTextAreaElement, value) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, text);

    // Puts the caret one place past `at`, then steps back onto it with a real key press.
    const caretLineAt = async (at: number) => {
      await area.evaluate((el: HTMLTextAreaElement, pos) => {
        el.focus();
        el.setSelectionRange(pos, pos);
      }, at + 1);
      await page.keyboard.press('ArrowLeft');
      await twoFrames(page);
      return area.evaluate((el: HTMLTextAreaElement) => {
        const body = el.closest('[class*="overflow-y-auto"]') as HTMLElement;
        // The visible words, in the highlights layer: walk its text to the caret.
        const layer = el.nextElementSibling as HTMLElement;
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        let left = el.selectionStart;
        let node = walker.nextNode() as Text | null;
        while (node && left >= node.length) {
          left -= node.length;
          node = walker.nextNode() as Text | null;
        }
        if (!node) return null;
        const range = document.createRange();
        range.setStart(node, left);
        range.setEnd(node, left + 1);
        const glyph = range.getBoundingClientRect();
        const view = body.getBoundingClientRect();
        return {
          scrolls: body.scrollHeight > body.clientHeight + 1,
          above: glyph.top - view.top,
          below: view.bottom - glyph.bottom,
        };
      });
    };

    const middle = text.indexOf('second study', Math.floor(text.length / 2));
    for (const at of [text.length - 8, 4, middle, text.length - 8, middle, 4]) {
      const caret = await caretLineAt(at);
      expect(caret, `the letter at ${at} is on the page`).not.toBeNull();
      expect(caret!.scrolls, 'the response is longer than the card').toBe(true);
      expect(caret!.above, `the caret at ${at} is below the top edge`).toBeGreaterThanOrEqual(0);
      expect(caret!.below, `the caret at ${at} is above the bottom edge`).toBeGreaterThanOrEqual(0);
    }
  });

  /**
   * A response is only worth marking if the student wrote it, so the writing
   * surface refuses pasted text — and the exemplars offer a student no
   * one-click route around it.
   */
  test('a student cannot paste a response in, or load one from the exemplars', async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openWorkspace(page);

    const surface = page.locator('textarea').first();
    await surface.click();
    await surface.type('My own opening sentence.');

    // The real gesture rather than a synthetic event — what has to hold is
    // that the BROWSER's own paste is refused. Chromium only: the other
    // engines' drivers do not grant clipboard access to a page under test, and
    // a paste that never reaches the page proves nothing. Same reasoning as
    // the wheel gesture in modal-scroll.spec.
    if (browserName === 'chromium') {
      await page.evaluate(() =>
        navigator.clipboard.writeText('A borrowed Band 6 paragraph.').catch(() => {})
      );
      await page.keyboard.press('ControlOrMeta+v');

      // Scoped by the guard's OWN wording, not by a phrase from its body.
      // `status` is a shared role on this page — the API health indicator is
      // one, and so is the verb ribbon's cue line — so a filter on prose from
      // the banner's second paragraph is a strict-mode violation waiting to
      // happen. "Pasting is switched off" is the banner's heading and
      // identifies it.
      //
      // This comment used to name the collision precisely: the ribbon's tier-2
      // subtitle ends "in your own words". It was already wrong when it was
      // written — that subtitle sat OUTSIDE the cue's `role="status"` span, so
      // the region never contained the phrase — and the footer has since
      // dropped the subtitle altogether in favour of a threshold clause. The
      // reason for the filter survives the correction, which is why it stays:
      // `getByRole('status')` still matches more than one node on this page.
      const pasteGuard = page.getByRole('status').filter({ hasText: /Pasting is switched off/i });
      await expect(pasteGuard).toBeVisible();
      await expect(pasteGuard).toContainText(/own words/i);
      await expect(surface).toHaveValue('My own opening sentence.');
    }

    // And the exemplars offer reading, not loading.
    const exemplars = page.getByRole('button', { name: /Sample Answers/i });
    if (await exemplars.count()) {
      await exemplars.first().click();
      await page.waitForTimeout(400);
      await expect(page.getByRole('button', { name: /^Use$/ })).toHaveCount(0);
    }
  });
});

/**
 * The live writing stats open from their whole header row, and the controls on
 * that row stay their own.
 *
 * jsdom cannot say which element a press lands on, so this asks the browser:
 * a press on the clock must reach the disclosure, a press on Pause must not
 * open the panel, and the Terms and structure pill must still open it. The
 * disclosure is a button laid over the row as a sibling of the timer, so this
 * is the check that the overlay sits where it is meant to.
 */
test.describe('the live writing stats disclosure', () => {
  test.describe.configure({ timeout: 120_000 });
  test.skip(({ isMobile }) => !!isMobile, 'the hit-test is taken once, at desk width');

  test('a press on the clock opens it, and Pause does not', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openWorkspace(page);

    const disclosure = page.getByRole('button', { name: /writing metrics/i });
    const timer = page.getByRole('timer').first();
    await timer.scrollIntoViewIfNeeded();
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');

    const centre = async (locator: typeof timer) => {
      const box = await locator.boundingBox();
      return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
    };
    const hitAt = (point: { x: number; y: number }) =>
      page.evaluate(
        ({ x, y }) =>
          (document.elementFromPoint(x, y) as HTMLElement | null)
            ?.closest('button')
            ?.getAttribute('aria-label') ?? null,
        point
      );

    // The clock is not a button of its own, and what lies under it is the disclosure.
    const clockPoint = await centre(timer);
    expect(await hitAt(clockPoint), 'a press on the clock does not reach the disclosure').toMatch(
      /writing metrics/i
    );
    await page.mouse.click(clockPoint.x, clockPoint.y);
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true');

    // Shut it from the word count, then press Pause: the panel stays shut.
    const words = page.getByText(/words of about/i).first();
    const wordsBox = await words.boundingBox();
    await page.mouse.click(wordsBox!.x + 5, wordsBox!.y + wordsBox!.height / 2);
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');

    const pause = page.getByRole('button', { name: /pause timer|start timer/i }).first();
    expect(await hitAt(await centre(pause)), 'Pause is covered by the disclosure').not.toMatch(
      /writing metrics/i
    );
    await pause.click();
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');

    // The pill is the visible label of the same disclosure, so it still opens it.
    // Exact, because the resting Draft check line also says "terms and structure".
    const pillPoint = await centre(page.getByText('Terms and structure', { exact: true }).first());
    await page.mouse.click(pillPoint.x, pillPoint.y);
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  });
});

/**
 * One column reads in the order a student works: the syllabus terms to weave in,
 * then the marking guide that says what earns the marks, and the exemplars last,
 * past everything a student reads while writing. The exemplars sit under the
 * writing card only when the cards are side by side (Workspace's
 * `exemplarsAtBottom`), so this is checked below the two-column breakpoint and
 * on a phone, where a regression would put a finished answer ahead of the
 * reference material it should follow.
 */
test.describe('the reference panels in one column', () => {
  test.describe.configure({ timeout: 120_000 });

  const PANELS = ['Syllabus terms', 'Marking guide', 'Sample answers'] as const;

  for (const width of [1024, 390]) {
    test(`read Syllabus terms, Marking guide, Sample answers at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await openWorkspace(page);
      await openQuestionWithOutcomes(page);
      await page.waitForTimeout(700);

      const tops = await page.evaluate(
        (names) => {
          // Each panel's header is the button that opens it, named by its title.
          const top = (name: string) => {
            const btn = Array.from(document.querySelectorAll('button')).find((b) =>
              (b.textContent ?? '').trim().startsWith(name)
            );
            return btn ? btn.getBoundingClientRect().top + window.scrollY : null;
          };
          return names.map((n) => ({ name: n, top: top(n) }));
        },
        PANELS as unknown as string[]
      );

      for (const { name, top } of tops) expect(top, `${name} is on the page`).not.toBeNull();
      const order = [...tops].sort((a, b) => (a.top as number) - (b.top as number));
      expect(order.map((t) => t.name)).toEqual([...PANELS]);
    });
  }

  // Focus Mode folds the left rail away, so the three panels ride under the writing
  // card instead. The Syllabus terms were the one it left out, which on a phone
  // meant writing with no list of the terms the marker rewards.
  for (const width of [1280, 390]) {
    test(`Focus Mode keeps all three, in the same order, at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await openWorkspace(page);
      await page
        // The toggle keeps one name and says its state in aria-pressed.
        .getByRole('button', { name: 'Focus mode', exact: true, pressed: false })
        .first()
        .click();
      await page.waitForTimeout(900);

      const names = await page.evaluate(
        (wanted) => {
          const found = wanted.map((name) => {
            const btn = Array.from(document.querySelectorAll('button[aria-expanded]')).find((b) =>
              (b.textContent ?? '').trim().startsWith(name)
            );
            return { name, top: btn ? btn.getBoundingClientRect().top + window.scrollY : null };
          });
          return found;
        },
        PANELS as unknown as string[]
      );

      for (const { name, top } of names) expect(top, `${name} is on the page`).not.toBeNull();
      const order = [...names].sort((a, b) => (a.top as number) - (b.top as number));
      expect(order.map((t) => t.name)).toEqual([...PANELS]);
    });
  }
});
