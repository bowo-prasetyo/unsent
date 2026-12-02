import { expect, test } from '@playwright/test';

// "Workflow" is the word for chained steps in both Unsent and Unsaid; "recipe" stays in the code only.
test('pages say "workflow", never "recipe"', async ({ page }) => {
  for (const path of ['./', 'library', 'tools/resize-images']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.locator('body').innerText(), path).not.toMatch(/recipe/i);
  }
  await page.goto('./');
  await page.getByRole('combobox', { name: 'Load a workflow' }).selectOption({ label: 'Web-ready photos (1920×1080 WebP)' });
  await expect(page.getByRole('heading', { name: '2. Workflow' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save workflow' })).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(/recipe/i);
});
