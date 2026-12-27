import { test, expect } from '@playwright/test';
import { signIn, clearOnboarding, openHeaderTool } from './support/workspace';

test('audit loading contains focus and the readouts stay under their headings', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(
    browserName !== 'chromium' || isMobile,
    'One desktop browser exercises all four widths.'
  );
  test.setTimeout(180_000);
  // Every course: the studio shows its loading dialog only while there is enough to
  // audit, and with one course it opens before there is anything to press.
  await signIn(page, 'admin', { courses: 'all' });
  await clearOnboarding(page);
  // The import toast has its own deliberate Tab stop above the modal.
  await expect(page.locator('[data-focus-trap-companion]')).toHaveCount(0, { timeout: 15000 });
  const open = () => openHeaderTool(page, /^Content Audit Studio$/);
  await open();
  const loading = page.getByRole('dialog', { name: 'Opening the studio' });
  const cancel = loading.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused({ timeout: 15000 });
  for (const key of ['Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    await expect(cancel).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(loading).toBeHidden();
  await open();
  const tree = page.getByRole('tree', { name: /Curriculum/ });
  await expect(tree).toBeVisible({ timeout: 90000 });
  await expect(tree.locator('[aria-level="3"]').first()).toBeVisible();
  for (const width of [768, 900, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    // Compare the guides themselves, across faculty, course and topic rows.
    await expect
      .poll(
        () =>
          tree.evaluate((el) => {
            const header = el.previousElementSibling!;
            const columns = (row: Element) =>
              Array.from(row.querySelectorAll('.border-l')).map(
                (c) => c.getBoundingClientRect().left
              );
            const expected = columns(header);
            if (expected.length !== 3) return false;
            return [1, 2, 3].every((level) => {
              const item = el.querySelector('[aria-level="' + level + '"]');
              if (!item) return false;
              const row = item.querySelector(':scope > div:not([aria-hidden]):not([role="group"])');
              if (!row) return false;
              const positions = columns(row);
              return (
                positions.length === 3 &&
                positions.every((left, i) => Math.abs(left - expected[i]) < 1)
              );
            });
          }),
        { message: 'readout alignment at ' + width + 'px' }
      )
      .toBe(true);
  }
});

test('audit search results can be folded and the studio can be closed and reopened', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(browserName !== 'chromium' || isMobile, 'One desktop browser exercises the studio.');
  await signIn(page, 'admin');
  await clearOnboarding(page);
  const open = () => openHeaderTool(page, /^Content Audit Studio$/);
  await open();

  const studio = page.getByRole('dialog', { name: 'Content audit studio' });
  const tree = studio.getByRole('tree');
  const course = tree.getByRole('treeitem', { name: /Enterprise Computing/, exact: false }).first();
  await expect(course).toHaveAttribute('aria-expanded', 'true');

  await studio.getByRole('searchbox').fill('Enterprise Computing');
  const reset = studio.getByRole('button', { name: 'Reset', exact: true });
  await expect(reset).toBeVisible();
  await studio.getByRole('button', { name: 'Collapse All' }).click();
  await expect(tree.getByRole('treeitem', { level: 2 })).toHaveCount(0);
  await expect(reset).toBeVisible();
  await studio.getByRole('button', { name: 'Expand All' }).click();
  await expect(course).toHaveAttribute('aria-expanded', 'true');
  await course.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(course).toHaveAttribute('aria-expanded', 'false');
  await reset.click();
  await expect(course).toHaveAttribute('aria-expanded', 'true');

  await studio.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(studio).toBeHidden();
  await open();
  await expect(studio).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(studio).toBeHidden();
});
