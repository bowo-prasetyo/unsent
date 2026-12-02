import { expect, test, type Page } from '@playwright/test';
import { addFiles, collectErrors, makeImage } from './helpers';

const png = async (page: Page, name = 'a.png') => ({ name, mimeType: 'image/png', buffer: await makeImage(page, 40, 30, 'image/png') });

test.describe('usability', () => {
  test('says why Process is disabled', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    const process = page.getByRole('button', { name: 'Process' });
    await expect(process).toBeDisabled();
    await expect(page.getByTestId('run-blocked')).toHaveText('Add files in step 1, then choose what to do with them in step 2.');

    await addFiles(page, [await png(page)]);
    await expect(page.getByTestId('run-blocked')).toHaveText('Choose what to do with these files in step 2.');
    await expect(process).toHaveAccessibleDescription('Choose what to do with these files in step 2.');

    await page.getByRole('button', { name: /Resize images/ }).click();
    await page.getByRole('spinbutton', { name: /Width/ }).fill('');
    await expect(page.getByTestId('run-blocked')).toContainText('Step 1 needs attention');

    await page.getByRole('spinbutton', { name: /Width/ }).fill('20');
    await expect(page.getByTestId('run-blocked')).toHaveCount(0);
    await expect(process).toBeEnabled();

    // Landing pages name the files they expect.
    await page.goto('tools/merge-pdf');
    await expect(page.getByTestId('run-blocked')).toHaveText(/^Add PDF.* in step 1 to start\.$/);
    expect(errors).toEqual([]);
  });

  test('change a lone operation: back to the suggestions', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [await png(page)]);
    await page.getByRole('button', { name: /Resize images/ }).click();
    await page.getByRole('button', { name: 'Change operation: Resize images' }).click();
    await expect(page.getByRole('heading', { name: 'Resize images' })).toHaveCount(0);
    await expect(page.locator('#suggestions')).toBeFocused();
    await page.getByRole('button', { name: /Convert images/ }).click();
    await expect(page.getByRole('heading', { name: 'Convert images' })).toBeVisible();
  });

  test('change one step of a recipe, keeping the others', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [await png(page)]);
    await page.getByRole('combobox', { name: 'Load a workflow' }).selectOption({ label: 'Web-ready photos (1920×1080 WebP)' });
    await page.getByRole('button', { name: 'Change operation: Convert images' }).click();
    const replace = page.getByRole('combobox', { name: 'Replace with' });
    await expect(replace).toBeFocused();

    // Escape closes it without changes.
    await page.keyboard.press('Escape');
    await expect(replace).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Convert images' })).toBeFocused();

    await page.getByRole('button', { name: 'Change operation: Convert images' }).click();
    await replace.selectOption({ label: 'Compress images' });
    await expect(page.locator('.steps h3')).toHaveText(['Resize images', 'Compress images']);
    await expect(page.getByRole('heading', { name: 'Compress images' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Process' })).toBeEnabled();
  });

  test('files dropped outside the drop zone are added, not opened by the browser', async ({ page }) => {
    await page.goto('./');
    const bytes = [...(await makeImage(page, 20, 20, 'image/png'))];
    const prevented = await page.evaluate((bytes) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], 'dropped.png', { type: 'image/png' }));
      const target = document.querySelector('.site-footer')!;
      const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true });
      target.dispatchEvent(over);
      const drop = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
      target.dispatchEvent(drop);
      return over.defaultPrevented && drop.defaultPrevented;
    }, bytes);
    expect(prevented).toBe(true);
    await expect(page.getByRole('list', { name: 'Selected files' })).toContainText('dropped.png');
  });

  test('focus moves to the results, and leaving before downloading them asks first', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [await png(page)]);
    await page.getByRole('button', { name: /Resize images/ }).click();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByTestId('results-heading')).toBeFocused();
    await expect(page.getByTestId('results-heading')).toBeInViewport();

    // In-app links ask with an in-page dialog; Stay keeps everything.
    const leave = page.getByRole('dialog', { name: 'Leave without your results?' });
    await page.getByRole('banner').getByRole('link', { name: 'Library' }).click();
    await expect(leave).toBeVisible();
    await expect(leave.getByRole('button', { name: 'Stay on this page' })).toBeFocused();
    await leave.getByRole('button', { name: 'Stay on this page' }).click();
    await expect(leave).toBeHidden();
    await expect(page).toHaveURL(/\/unsent\/$/);
    await expect(page.getByTestId('results-heading')).toBeVisible();

    // Closing or reloading the tab gets the browser's own check.
    let asked = '';
    page.once('dialog', (d) => {
      asked = d.type();
      void d.dismiss(); // Stay.
    });
    await page.reload({ waitUntil: 'commit', timeout: 2000 }).catch(() => {});
    await expect.poll(() => asked).toBe('beforeunload');
    await expect(page.getByTestId('results-heading')).toBeVisible();

    // Once downloaded, leaving is quiet.
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /^Download / }).click();
    await download;
    let dialogs = 0;
    page.on('dialog', (d) => {
      dialogs++;
      void d.dismiss();
    });
    await page.getByRole('banner').getByRole('link', { name: 'Library' }).click();
    await expect(page).toHaveURL(/\/unsent\/library$/);
    expect(dialogs).toBe(0);
  });

  test('the Back button asks before leaving results that were not downloaded', async ({ page }) => {
    await page.goto('library');
    await page.getByRole('link', { name: 'All tools' }).first().click();
    await expect(page).toHaveURL(/\/unsent\/$/);
    await addFiles(page, [await png(page)]);
    await page.getByRole('button', { name: /Resize images/ }).click();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByTestId('results-heading')).toBeFocused();

    const leave = page.getByRole('dialog', { name: 'Leave without your results?' });
    await page.goBack();
    await expect(leave).toBeVisible();
    // The page stays put meanwhile, address bar included.
    await expect(page).toHaveURL(/\/unsent\/$/);
    await page.keyboard.press('Escape');
    await expect(leave).toBeHidden();
    await expect(page.getByTestId('results-heading')).toBeVisible();

    // Asked again on the next Back; Leave goes where Back was heading.
    await page.goBack();
    await expect(leave).toBeVisible();
    await leave.getByRole('button', { name: 'Leave' }).click();
    await expect(page).toHaveURL(/\/unsent\/library$/);
    await expect(page.getByRole('heading', { name: 'Your library' })).toBeVisible();

    // Forward again: no results any more, so no question.
    await page.goForward();
    await expect(page).toHaveURL(/\/unsent\/$/);
    await expect(leave).toBeHidden();
  });
});
