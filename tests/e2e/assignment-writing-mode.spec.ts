import { test, expect } from '@playwright/test';
import { clearOnboarding, openFirstQuestion, signIn } from './support/workspace';

test('teachers share the exact question in either writing mode', async ({
  page,
  browser,
  browserName,
  isMobile,
}) => {
  test.skip(browserName !== 'chromium' || isMobile, 'One browser covers the shared link workflow.');
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (link: string) => sessionStorage.setItem('copied-assignment-link', link),
      },
    });
  });
  await signIn(page, 'teacher');
  await clearOnboarding(page);
  await openFirstQuestion(page);
  const share = page.getByRole('button', { name: 'Share assignment link' }).first();
  const dialog = page.getByRole('dialog', { name: 'Share assignment link' });
  const links: URL[] = [];
  let openedQuestion: string | null = null;
  for (const mode of ['Exam', 'Coach']) {
    await share.click();
    await dialog.getByRole('button', { name: `Copy ${mode} Mode link` }).click();
    const copied = await page.evaluate(() => sessionStorage.getItem('copied-assignment-link'));
    expect(copied).toBeTruthy();
    const link = new URL(copied!);
    expect(link.searchParams.get('assignMode')).toBe(mode.toLowerCase());
    links.push(link);
    await page.goto(link.toString());
    const loaded = page.getByText(/^Assignment loaded:/);
    await expect(loaded).toBeVisible({ timeout: 30_000 });
    if (openedQuestion) await expect(loaded).toHaveText(openedQuestion);
    else openedQuestion = await loaded.textContent();
    await expect(page.getByRole('button', { name: `${mode} mode`, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByRole('textbox', { name: 'Your response', exact: true })).toBeVisible();
    if (mode === 'Exam') {
      await expect(page.getByRole('button', { name: /Sample answers/i })).toHaveCount(0);
    }
  }
  expect(links[0].searchParams.get('assign')).toEqual(links[1].searchParams.get('assign'));

  const student = await browser.newContext();
  try {
    const receiver = await student.newPage();
    // Open the link before signing in or importing the curriculum.
    await receiver.goto(links[0].toString());
    await receiver.fill('#username', 'user');
    await receiver.fill('#password', 'user');
    await receiver.click('button[type=submit]');
    await clearOnboarding(receiver);
    await expect(receiver.getByText(/Exam Mode is unavailable on your plan/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(receiver.getByRole('button', { name: 'Coach mode', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(receiver.getByLabel('Your response', { exact: true })).toBeVisible();
  } finally {
    await student.close();
  }
});
