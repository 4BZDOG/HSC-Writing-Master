import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { clearOnboarding, signIn } from './support/workspace';

// Closes the Quick start guide if it opened. It can follow the subject picker,
// so a test that goes on to write has to take it off the page first.
const dismissQuickStart = async (page: Page) => {
  const startWriting = page.getByRole('button', { name: 'Start writing' });
  await startWriting.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
  if (await startWriting.isVisible()) await startWriting.click();
};

// Runs only in the test-site-chromium project (port 3200), whose server has the
// course unlock test site switched on. playwright.config.ts keeps it out of the
// other projects, so it needs no skip of its own.
test('a demo student chooses subjects and unlocks another one on a later sign-in', async ({
  page,
}) => {
  test.setTimeout(120_000);
  page.on('pageerror', (error) => console.error(error.stack));
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(message.text());
  });
  page.setDefaultTimeout(12_000);
  // Every course, because this test picks two subjects and unlocks a third.
  await signIn(page, 'user', { courses: 'all' });
  await clearOnboarding(page);
  const first = page.getByRole('dialog', { name: 'Choose your HSC subjects' });
  await first.getByRole('checkbox', { name: /enterprise computing/i }).check();
  await first.getByRole('checkbox', { name: /software engineering/i }).check();
  await first
    .getByRole('combobox', { name: 'Starting subject' })
    .selectOption({ label: 'Enterprise Computing' });
  await first.getByRole('button', { name: 'Continue to writing' }).click();
  // The subject picker comes before the Quick start guide, so the guide opens
  // once the picker is saved. A student closes it before writing.
  await dismissQuickStart(page);
  await expect(page.getByRole('heading', { name: /writing prompt/i })).toBeVisible();
  await expect(page.getByText('Enterprise Computing', { exact: true }).first()).toBeVisible();

  // Drop this tab's authentication while keeping its existing subjects and curriculum.
  await page.getByRole('button', { name: 'Open your profile' }).click();
  await page.getByRole('button', { name: /^log out$/i }).click();
  await signIn(page, 'user', { courses: 'all' });
  await dismissQuickStart(page);
  await expect(page.getByRole('dialog', { name: 'Choose your HSC subjects' })).toHaveCount(0);

  const mySubjects = page.getByRole('button', { name: 'My subjects', exact: true });
  const manage = page.getByRole('dialog', { name: 'My subjects' });
  await mySubjects.click();
  await expect(manage.getByRole('checkbox', { name: /enterprise computing/i })).toBeChecked();
  await expect(manage.getByRole('checkbox', { name: /software engineering/i })).toBeChecked();
  await manage.getByRole('button', { name: /unlock marking for.*business studies/i }).click();
  await page
    .getByRole('dialog', { name: /Unlock Business Studies/i })
    .getByRole('button', { name: /unlock for/i })
    .click();
  await page.getByRole('button', { name: 'Cancel checkout' }).click();
  await mySubjects.click();
  await expect(manage.getByRole('checkbox', { name: /business studies/i })).toBeChecked();
  await manage.getByRole('button', { name: /unlock marking for.*business studies/i }).click();
  await page
    .getByRole('dialog', { name: /Unlock Business Studies/i })
    .getByRole('button', { name: /unlock for/i })
    .click();
  await page.getByRole('button', { name: 'Complete test purchase' }).click();
  await expect(page.getByText(/Business Studies is unlocked/)).toBeVisible();
  await mySubjects.click();
  await expect(manage.getByText('Purchased', { exact: true })).toHaveCount(1);
  await expect(
    manage.getByRole('button', { name: /unlock marking for.*business studies/i })
  ).toHaveCount(0);
});
