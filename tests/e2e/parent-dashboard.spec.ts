import { expect, Page, test } from '@playwright/test';
import { clearOnboarding, stillBackground } from './support/workspace';
import { expectOnTop } from './support/paint';

/**
 * The parent account, as it lands. A parent is sent to the children dashboard
 * rather than the workspace, can step into the question bank, and can step back
 * out to the dashboard.
 *
 * Mock mode has no online account service, so the dashboard shows its "needs an
 * online account" state here; the round trip is the same either way. Waits are
 * generous on purpose: a cold dev server and a loaded WebKit runner both take far
 * longer than Chromium does locally.
 */

const signInAsParent = async (page: Page) => {
  await stillBackground(page);
  await page.goto('/');
  await page.fill('#username', 'parent');
  await page.fill('#password', 'parent');
  await page.click('button[type=submit]');

  // The terms gate applies to every signed-in account, parents included.
  const agree = page.getByRole('button', { name: /agree and continue/i });
  await agree.waitFor({ state: 'visible', timeout: 60_000 }).catch(() => {});
  if (await agree.count()) {
    const gate = page.getByRole('dialog').filter({ has: agree });
    await gate.getByRole('checkbox').first().check({ timeout: 60_000 });
    await agree.click({ timeout: 60_000 });
    await agree.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {});
  }
};

test.describe('parent dashboard', () => {
  test.describe.configure({ timeout: 180_000 });

  test('a parent lands on the dashboard and can browse and come back', async ({ page }) => {
    await signInAsParent(page);

    const heading = page.getByRole('heading', { name: 'Your children', level: 1 });
    await expect(heading).toBeVisible({ timeout: 60_000 });
    await expect(
      page.getByRole('heading', { name: 'Parent accounts need an online account' })
    ).toBeVisible();

    // Visible is not the same as readable. The dashboard once sat beneath the
    // app's own background, and every check above still passed while it was
    // blank, so each key element is also checked to be what is painted on top.
    await expectOnTop(heading);
    await expectOnTop(page.getByRole('button', { name: 'Browse questions' }));
    await expectOnTop(page.getByRole('region', { name: 'Parent accounts need an online account' }));

    // A parent may never open the workspace, which used to be the only code that set
    // the class `dark:` styles key on: the dashboard drew light borders and chips here.
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    // Browse questions leaves the dashboard for the question bank.
    // On a cold dev server the first click can land before the lazy question bank
    // has loaded and be lost, so the click is retried until the bank opens.
    const back = page.getByRole('button', { name: 'Back to your children' });
    await expect(async () => {
      if (!(await back.isVisible())) {
        await page.getByRole('button', { name: 'Browse questions' }).click({ timeout: 10_000 });
      }
      await expect(back).toBeVisible({ timeout: 15_000 });
    }).toPass({ timeout: 90_000 });
    await expect(heading).toHaveCount(0);

    // First-run dialogs (quick start, syllabus import) open over the question
    // bank. The shared helper clears them, as it does for every other spec.
    await clearOnboarding(page);

    // And the way back returns to the dashboard.
    await back.click({ timeout: 60_000 });
    await expect(heading).toBeVisible({ timeout: 60_000 });
    await expectOnTop(heading);
  });
});
