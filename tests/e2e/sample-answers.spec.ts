import { expect, test } from '@playwright/test';
import { openPanel, openWorkspace } from './support/workspace';

/**
 * The Sample answers panel, read the way a student reads it: open the panel, open the
 * lowest answer, then step up to the next one. jsdom has no layout, so what is asked of
 * the browser here is that the open answer fits the screen and that the step up lands on
 * a level the student can see. Each width attaches a picture to the report.
 */
test.describe('reading up the sample answers', () => {
  test.describe.configure({ timeout: 120_000 });

  for (const width of [1440, 390]) {
    test(`steps from one level to the next at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await openWorkspace(page);
      await openPanel(page, /^Sample answers/i);

      const levels = page.locator('button[data-exemplar-mark]');
      const count = await levels.count();
      test.skip(count < 2, 'this question has one level, so there is nothing to step to');

      const lower = levels.nth(count - 1);
      await lower.click();
      await expect(lower).toHaveAttribute('aria-expanded', 'true');
      await page.waitForTimeout(700);

      const row = page.locator('[data-exemplar-row]').nth(count - 1);
      await expect(row.getByText(/^(Written|A sample answer|A student|Submitted)/)).toBeVisible();
      const overflow = await row.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow, 'the open answer is wider than its row').toBeLessThanOrEqual(1);
      await testInfo.attach(`open-answer-${width}`, {
        body: await row.screenshot(),
        contentType: 'image/png',
      });

      await row.getByRole('button', { name: /^Compare with the / }).click();
      const upper = levels.nth(count - 2);
      await expect(upper).toHaveAttribute('aria-expanded', 'true');
      await expect(upper).toBeFocused();
      await page.waitForTimeout(700);
      await expect(upper).toBeInViewport();
      await testInfo.attach(`panel-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }
});
