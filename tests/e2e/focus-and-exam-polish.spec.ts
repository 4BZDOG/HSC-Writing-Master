import { test, expect } from '@playwright/test';
import { clearOnboarding, EVALUATE_BUTTON, openFirstQuestion, signIn } from './support/workspace';
import { stubMarking } from './support/markingStub';

/**
 * Focus Mode and Exam Mode, from the writing card's side.
 *
 * Exam Mode is a Plus feature, so the exam cases sign in as `teacher`, which holds
 * Plus through the staff perk. The corner cases sign in as `admin`, the only
 * account that sees the API usage counter.
 */

const ANSWER = 'Outline the language features, forms, and the audience and purpose of the text.';

test.describe('handing in an exam response', () => {
  test.describe.configure({ timeout: 120_000 });

  test('Coach comes back and the clock stops at hand-in', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, 'teacher');
    await clearOnboarding(page);
    await openFirstQuestion(page);

    await page.getByRole('button', { name: 'Exam mode' }).first().click();
    await expect(page.getByRole('button', { name: 'Exam mode' }).first()).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await page.locator('textarea').first().fill(ANSWER);

    await stubMarking(page);
    await page.getByRole('button', { name: EVALUATE_BUTTON }).first().click();

    // Marking happened, and the aids the placard put away are back.
    await expect(page.getByText(/your answer, one mark higher/i).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: 'Coach mode' }).first()).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByRole('heading', { name: 'Exam conditions' })).toHaveCount(0);

    // The clock has stopped: the same reading, several seconds on.
    const timer = page.getByRole('timer').first();
    const atHandIn = await timer.innerText();
    await page.waitForTimeout(3_000);
    await expect(timer).toHaveText(atHandIn);
  });
});

test.describe('Focus Mode leaves out the corner notices', () => {
  test.describe.configure({ timeout: 120_000 });

  test('the healthy connection dot and the usage counter step aside', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, 'admin');
    await clearOnboarding(page);
    await openFirstQuestion(page);

    const dot = page.getByRole('status', { name: 'The AI service is working.' });
    const counter = page.getByRole('button', { name: /Show API usage details/ });
    await expect(dot).toBeVisible({ timeout: 20_000 });
    await expect(counter).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Focus mode' }).first().click();
    await expect(page.getByRole('button', { name: 'Exit focus mode' })).toBeVisible();
    await expect(dot).toBeHidden();
    await expect(counter).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(dot).toBeVisible();
    await expect(counter).toBeVisible();
  });
});

test.describe('Exam Mode uses the window, and Focus Wide fills it', () => {
  test.describe.configure({ timeout: 120_000 });
  // These measure the two-column and Wide layouts at desktop widths. A phone
  // project is not the place for them, and its emulated viewport is not the one
  // they set.
  test.skip(({ isMobile }) => isMobile, 'Desktop layouts only');

  test('the writing area takes the window, and one clock shows on screen', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await signIn(page, 'teacher');
    await clearOnboarding(page);
    await openFirstQuestion(page);

    await page.getByRole('button', { name: 'Exam mode' }).first().click();
    await page.locator('textarea').first().fill(ANSWER);

    // The two main cards run down to the conditions row, so the writing area is
    // the height of the window and not a strip above empty space.
    const textarea = page.locator('textarea').first();
    await expect.poll(async () => (await textarea.boundingBox())?.height ?? 0).toBeGreaterThan(500);
    // Nothing sits below the fold: the page is no taller than the window.
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(pageHeight).toBeLessThanOrEqual(1080);
    // The timer strip is on screen, so the copy in the writing card's footer steps aside.
    await expect(page.getByRole('timer').first()).toBeInViewport();
    await expect(page.locator('.exam-footer-clock > *').first()).toBeHidden();
  });

  test('Focus Wide runs the question, the scenario and the writing lines across the card, on one left edge', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await signIn(page, 'teacher');
    await clearOnboarding(page);
    await openFirstQuestion(page);

    await page.getByRole('button', { name: 'Focus mode' }).first().click();
    await page.getByRole('radio', { name: 'Wide' }).click();
    await page.locator('textarea').first().fill(ANSWER);

    // Read the card, the writing text and the prompt's own text in one evaluate, so
    // the three left edges are measured at the same moment.
    const m = await page
      .locator('textarea')
      .first()
      .evaluate((ta) => {
        const card = ta.closest<HTMLElement>('[class*="rounded-surface"]');
        const heading = Array.from(
          document.querySelectorAll<HTMLElement>('h2, [role="heading"][aria-level="2"]')
        ).find((h) => h.closest('.z-10.flex.flex-col')?.textContent?.includes('Context scenario'));
        const body = heading?.closest<HTMLElement>('.z-10.flex.flex-col');
        const scenario = body
          ? (Array.from(body.children).find((c) => /Context scenario/.test(c.textContent ?? '')) as
              | HTMLElement
              | undefined)
          : undefined;
        return {
          cardWidth: card?.getBoundingClientRect().width ?? 0,
          textareaWidth: ta.getBoundingClientRect().width,
          question: heading?.getBoundingClientRect().left ?? null,
          scenario: scenario?.getBoundingClientRect().left ?? null,
          writing: ta.getBoundingClientRect().left + parseFloat(getComputedStyle(ta).paddingLeft),
        };
      });

    // The writing lines fill the card (at 640px they filled a third of it).
    expect(m.textareaWidth).toBeGreaterThanOrEqual(m.cardWidth * 0.9);
    // The question, the scenario row and the writing text start on one edge.
    expect(m.question).not.toBeNull();
    expect(m.scenario).not.toBeNull();
    expect(Math.abs((m.question ?? 0) - m.writing)).toBeLessThanOrEqual(2);
    expect(Math.abs((m.scenario ?? 0) - m.writing)).toBeLessThanOrEqual(2);
  });

  test('Focus Stacked grows with the window, and the reference panels grow with it', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await signIn(page, 'teacher');
    await clearOnboarding(page);
    await openFirstQuestion(page);

    await page.getByRole('button', { name: 'Focus mode' }).first().click();
    await page.getByRole('radio', { name: 'Stacked' }).click();

    const cardWidth = () =>
      page
        .locator('textarea')
        .first()
        .evaluate(
          (ta) => ta.closest('[class*="rounded-surface"]')?.getBoundingClientRect().width ?? 0
        );
    await expect.poll(cardWidth).toBeGreaterThanOrEqual(1400);

    // The panels under the card are as wide as it is, give or take their borders.
    const width = await cardWidth();
    for (const name of [/syllabus terms/i, /marking guide/i, /sample answers/i]) {
      const toggle = page.locator('button[aria-expanded]').filter({ hasText: name }).last();
      const box = await toggle.boundingBox();
      expect(box?.width ?? 0, `${name} spans the column`).toBeGreaterThanOrEqual(width * 0.9);
    }

    // A laptop keeps the column it had.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(cardWidth).toBeLessThanOrEqual(1024);
  });
});
