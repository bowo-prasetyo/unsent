import { expect, test, type Page } from '@playwright/test';
import { addFiles, collectErrors, downloadBytes, makeImage, makePdf } from './helpers';

/** The settings record as stored in IndexedDB. */
const storedSettings = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open('file-studio');
        open.onsuccess = () => {
          const req = open.result.transaction('settings').objectStore('settings').get('settings');
          req.onsuccess = () => resolve(req.result ?? null);
        };
      }),
  );

/** Save the current steps as a recipe through the in-page name form. */
async function saveRecipe(page: Page, name: string) {
  await page.getByRole('button', { name: 'Save workflow' }).click();
  const form = page.getByRole('form', { name: 'Workflow name' });
  await expect(form.getByRole('textbox', { name: 'Workflow name' })).toBeFocused();
  await form.getByRole('textbox', { name: 'Workflow name' }).fill(name);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);
}

test.describe('library: saved recipes', () => {
  test('save a recipe, keep it across reloads, use, rename and delete it', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    await addFiles(page, [{ name: 'a.png', mimeType: 'image/png', buffer: await makeImage(page, 40, 30, 'image/png') }]);
    await page.getByRole('combobox', { name: 'Load a workflow' }).selectOption({ label: 'Web-ready photos (1920×1080 WebP)' });
    await saveRecipe(page, 'My web set');
    await expect(page.getByText('Saved in your library.')).toBeVisible();

    await page.reload();
    await page.getByRole('banner').getByRole('link', { name: 'Library' }).click();
    await expect(page).toHaveURL(/\/unsent\/library$/);
    const list = page.getByRole('list', { name: 'Saved workflows' });
    await expect(list).toContainText('My web set');
    await expect(list).toContainText('Resize images → Convert images');

    await list.getByRole('button', { name: 'Use' }).click();
    await expect(page).toHaveURL(/\/unsent\/$/);
    await expect(page.getByRole('heading', { name: 'Resize images' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Convert images' })).toBeVisible();

    await page.goto('library');
    await page.getByRole('button', { name: 'Rename My web set' }).click();
    const rename = page.getByRole('form', { name: 'New name' });
    await rename.getByRole('textbox').fill('Renamed set');
    await rename.getByRole('button', { name: 'Rename' }).click();
    await expect(list).toContainText('Renamed set');
    await expect(page.getByRole('button', { name: 'Rename Renamed set' })).toBeFocused();

    // Escape cancels the check; nothing is deleted.
    await page.getByRole('button', { name: 'Delete Renamed set' }).click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(list).toContainText('Renamed set');
    await page.getByRole('button', { name: 'Delete Renamed set' }).click();
    await page.getByRole('button', { name: 'Yes, delete' }).click();
    await expect(page.getByText('No saved workflows yet.')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('export and import recipes into another browser profile; invalid entries are skipped', async ({ page, browser }) => {
    await page.goto('./');
    await addFiles(page, [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: await makePdf(1) }]);
    await page.getByRole('button', { name: /Rotate PDF pages/ }).click();
    await saveRecipe(page, 'Rotate all');
    // Wait for the write to land before leaving the page.
    await expect(page.getByText('Saved in your library.')).toBeVisible();
    await page.goto('library');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export' }).click();
    const exported = JSON.parse((await downloadBytes(await downloadPromise)).toString());
    expect(exported).toMatchObject({ format: 'file-studio-recipes', recipes: [{ name: 'Rotate all', steps: [{ opId: 'pdf.rotate' }] }] });

    // A fresh profile: empty library. Add a bogus recipe to the file to check it is refused.
    exported.recipes.push({ name: 'Evil', steps: [{ opId: 'shell.run', params: {} }] });
    const other = await browser.newContext();
    const page2 = await other.newPage();
    await page2.goto('http://localhost:4173/unsent/library');
    await expect(page2.getByText('No saved workflows yet.')).toBeVisible();
    await page2.getByTestId('recipes-import').setInputFiles({ name: 'recipes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
    await expect(page2.getByText('Imported 1 workflow. Skipped 1: “Evil” (unknown operation "shell.run").')).toBeVisible();
    await expect(page2.getByRole('list', { name: 'Saved workflows' })).toContainText('Rotate all');
    await other.close();
  });

  test('recipes saved by earlier versions (localStorage) are moved into the library', async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('migrated-once')) {
        localStorage.setItem('file-studio.recipes.v1', JSON.stringify([{ id: 'user.1', name: 'Legacy recipe', steps: [{ opId: 'pdf.merge', params: { fileName: 'm.pdf' } }] }]));
        localStorage.setItem('migrated-once', '1');
      }
    });
    await page.goto('library');
    await expect(page.getByRole('list', { name: 'Saved workflows' })).toContainText('Legacy recipe');
    expect(await page.evaluate(() => localStorage.getItem('file-studio.recipes.v1'))).toBeNull();
  });

  test('the library page is pre-rendered, hydrates cleanly and is never indexed', async ({ page, request }) => {
    const errors = collectErrors(page);
    const response = await page.goto('library');
    const html = await response!.text();
    expect(html).toContain('<h1>Your library</h1>');
    expect(html).toContain('<meta name="robots" content="noindex" />');
    await expect(page.getByRole('heading', { name: 'Saved workflows' })).toBeVisible();
    expect(await (await request.get('sitemap.xml')).text()).not.toContain('library');
    expect(errors).toEqual([]);
  });
});

test.describe('library: history', () => {
  test('runs are recorded without file contents, can be re-used, switched off and cleared', async ({ page }) => {
    await page.goto('tools/merge-pdf');
    await addFiles(page, [
      { name: 'contract.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
      { name: 'annex.pdf', mimeType: 'application/pdf', buffer: await makePdf(1) },
    ]);
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    await expect(page.getByText('1 file ready')).toBeVisible();

    await page.goto('library');
    const runs = page.getByRole('list', { name: 'Recent runs' });
    await expect(runs).toContainText('Merge PDFs');
    await expect(runs).toContainText('Done');
    await expect(runs).toContainText('2 files (PDF');
    await expect(runs).toContainText('contract.pdf, annex.pdf');
    // Only metadata is stored: no Blob/ArrayBuffer anywhere in the database.
    const stored = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const open = indexedDB.open('file-studio');
          open.onsuccess = () => {
            const req = open.result.transaction('history').objectStore('history').getAll();
            req.onsuccess = () => resolve(JSON.stringify(req.result.map((e: Record<string, unknown>) => Object.values(e).map((v) => Object.prototype.toString.call(v)))));
          };
        }),
    );
    expect(stored).not.toMatch(/Blob|ArrayBuffer|File\]/);

    await runs.getByRole('button', { name: 'Use these settings' }).click();
    await expect(page).toHaveURL(/\/unsent\/$/);
    await expect(page.getByRole('heading', { name: 'Merge PDFs' })).toBeVisible();

    // Switch history off: new runs are not recorded.
    await page.goto('library');
    await page.getByLabel('Keep a history of runs').uncheck();
    // Wait until the setting is stored before leaving the page.
    await expect.poll(() => storedSettings(page)).toMatchObject({ keepHistory: false });
    await page.goto('tools/rotate-pdf');
    await addFiles(page, [{ name: 'x.pdf', mimeType: 'application/pdf', buffer: await makePdf(1) }]);
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText('1 file ready')).toBeVisible();
    await page.goto('library');
    await expect(runs.getByRole('listitem')).toHaveCount(1);

    await page.getByRole('button', { name: 'Clear history' }).click();
    await page.getByRole('button', { name: 'Yes, clear' }).click();
    await expect(page.getByText('History is off. Runs are not recorded.')).toBeVisible();
  });
});

test.describe('memory pre-flight', () => {
  test('on a low-memory device, warns and runs files one at a time', async ({ page }) => {
    // Pretend this is a 512 MB device: a budget of 128 MB.
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 0.5 }));
    await page.goto('tools/resize-images');
    const photo = await makeImage(page, 3000, 2000, 'image/png');
    await addFiles(page, [1, 2, 3].map((i) => ({ name: `big-${i}.png`, mimeType: 'image/png', buffer: photo })));
    const notice = page.getByTestId('memory-notice');
    await expect(notice).toContainText('This browser can probably use about 128 MB on this device');
    await expect(notice).toContainText('files will be processed one at a time instead of');
    // It still runs, one at a time.
    await page.getByRole('button', { name: 'Process 3 files' }).click();
    await expect(page.getByText('3 files ready')).toBeVisible({ timeout: 60_000 });
  });

  test('stays quiet for ordinary jobs', async ({ page }) => {
    await page.goto('tools/resize-images');
    await addFiles(page, [{ name: 'small.png', mimeType: 'image/png', buffer: await makeImage(page, 400, 300, 'image/png') }]);
    await expect(page.getByRole('button', { name: 'Process' })).toBeEnabled();
    await page.waitForTimeout(300);
    await expect(page.getByTestId('memory-notice')).toHaveCount(0);
  });

  test('on an iPhone, flags images larger than the canvas can draw', async ({ browser }) => {
    const iphone = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
    const page = await iphone.newPage();
    await page.goto('http://localhost:4173/unsent/tools/resize-images');
    const big = await makeImage(page, 5000, 4000, 'image/png');
    await addFiles(page, [{ name: 'panorama.png', mimeType: 'image/png', buffer: big }]);
    await expect(page.getByTestId('memory-notice')).toContainText('“panorama.png” is 5000×4000 pixels (20 MP), more than this browser can draw (17 MP)');
    await iphone.close();
  });
});
