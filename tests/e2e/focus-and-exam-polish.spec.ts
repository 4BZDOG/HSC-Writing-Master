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
