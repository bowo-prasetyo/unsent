import { expect, test, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readdirSync, readFileSync } from 'node:fs';
import { addFiles, collectErrors, downloadBytes, imageSize } from './helpers';

const cameraDir = new URL('../test/corpus/camera/', import.meta.url);
const cameraPhotos = () =>
  readdirSync(cameraDir)
    .filter((n) => n.endsWith('.jpg'))
    .sort()
    .map((name) => ({
      name,
      mimeType: 'image/jpeg',
      buffer: readFileSync(new URL(name, cameraDir)),
    }));

/** Every file in the spill folder of the Origin Private File System, as "tab/file". */
const spilled = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    let base: FileSystemDirectoryHandle;
    try {
      base = await root.getDirectoryHandle('file-studio-spill');
    } catch {
      return [];
    }
    const out: string[] = [];
    try {
      type Iter = FileSystemDirectoryHandle & {
        entries(): AsyncIterable<[string, FileSystemHandle]>;
      };
      for await (const [tab, handle] of (base as Iter).entries()) {
        if (handle.kind !== 'directory') continue;
        for await (const [name] of (handle as Iter).entries()) out.push(`${tab}/${name}`);
      }
    } catch {
      return null; // A folder was deleted while listing; ask again.
    }
    return out.sort();
  });

async function storeResultsOnDisk(page: Page, option: 'Always' | 'Never' | 'When a batch is large (recommended)') {
  await page.goto('library');
  await page.getByLabel('Save results in this browser’s storage').selectOption({ label: option });
  // Wait until IndexedDB has it.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('file-studio');
            open.onsuccess = () => {
              const req = open.result.transaction('settings').objectStore('settings').get('settings');
              req.onsuccess = () => resolve((req.result as { resultsOnDisk?: string } | undefined)?.resultsOnDisk);
            };
          }),
      ),
    )
    .toBe(option === 'Always' ? 'always' : option === 'Never' ? 'never' : 'auto');
}

test.describe('results on disk (OPFS)', () => {
  test('a batch spills to disk: final results only, a streamed ZIP, and nothing left after clearing', async ({ page }) => {
    const errors = collectErrors(page);
    await storeResultsOnDisk(page, 'Always');
    await page.goto('./');
    const photos = cameraPhotos();
    await addFiles(page, photos);
    await page.getByRole('combobox', { name: 'Load a workflow' }).selectOption({ label: 'Web-ready photos (1920×1080 WebP)' });
    await expect(page.getByTestId('spill-notice')).toBeVisible();
    await page.getByRole('button', { name: `Process ${photos.length} files` }).click();
    await expect(page.getByText(`${photos.length} files ready`)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('results-on-disk')).toBeVisible();

    // Two steps ran (resize, then convert), but the resized intermediates are gone: one file per result.
    await expect.poll(async () => (await spilled(page))?.length).toBe(photos.length);

    // The ZIP is built from the files on disk and written to disk as well.
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download all (ZIP)' }).click();
    const zip = unzipSync(new Uint8Array(await downloadBytes(await downloadPromise)));
    expect(Object.keys(zip).sort()).toEqual(photos.map((p) => p.name.replace('.jpg', '.webp')).sort());
    for (const bytes of Object.values(zip)) expect(strFromU8(bytes.subarray(8, 12))).toBe('WEBP');
    const one = Object.entries(zip).find(([n]) => n === 'fujifilm-dx10.webp')!;
    expect(await imageSize(page, one[1])).toEqual({
      width: 1024,
      height: 768,
      type: 'webp',
    });
    await expect.poll(async () => (await spilled(page))?.length).toBe(photos.length + 1);

    // A single result downloads straight from disk too.
    const single = page.waitForEvent('download');
    await page.getByRole('list', { name: 'Output files' }).getByRole('button', { name: 'Download' }).first().click();
    expect(strFromU8((await downloadBytes(await single)).subarray(8, 12))).toBe('WEBP');

    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect.poll(() => spilled(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('results used as new input stay on disk until cleared', async ({ page }) => {
    await storeResultsOnDisk(page, 'Always');
    await page.goto('tools/remove-photo-metadata');
    await addFiles(page, cameraPhotos().slice(0, 3));
    await page.getByRole('button', { name: 'Process 3 files' }).click();
    await expect(page.getByText('3 files ready')).toBeVisible();
    await expect.poll(async () => (await spilled(page))?.length).toBe(3);
    await page.getByRole('button', { name: 'Use as new input' }).click();
    await expect(page.getByRole('list', { name: 'Selected files' }).getByRole('listitem')).toHaveCount(3);
    // Still there: the new inputs read from these files.
    await page.waitForTimeout(300);
    expect((await spilled(page))?.length).toBe(3);
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect.poll(() => spilled(page)).toEqual([]);
  });

  test('files left by a closed tab are removed on the next visit, but an open tab’s are not', async ({ page, context }) => {
    await page.goto('./');
    // Wait for this tab's own start-up (lock taken, clean-up done).
    await expect
      .poll(() => page.evaluate(async () => (await navigator.locks.query()).held?.filter((l) => l.name?.startsWith('file-studio-spill:')).length))
      .toBe(1);
    await page.evaluate(async () => {
      const base = await (await navigator.storage.getDirectory()).getDirectoryHandle('file-studio-spill', { create: true });
      // A tab that is still open holds its lock...
      await new Promise<void>((held) => void navigator.locks.request('file-studio-spill:open-tab', () => (held(), new Promise(() => undefined))));
      await (await base.getDirectoryHandle('open-tab', { create: true })).getFileHandle('kept', { create: true });
      // ...a tab that closed (or crashed) left a folder that nobody holds.
      await (await base.getDirectoryHandle('closed-tab', { create: true })).getFileHandle('left-behind', { create: true });
    });
    expect(await spilled(page)).toEqual(['closed-tab/left-behind', 'open-tab/kept']);
    const next = await context.newPage();
    await next.goto('./');
    await expect.poll(() => spilled(next)).toEqual(['open-tab/kept']);
  });

  test('“Never” keeps results in memory', async ({ page }) => {
    await storeResultsOnDisk(page, 'Never');
    await page.goto('tools/remove-photo-metadata');
    await addFiles(page, cameraPhotos().slice(0, 2));
    await expect(page.getByTestId('spill-notice')).toHaveCount(0);
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    await expect(page.getByText('2 files ready')).toBeVisible();
    await expect(page.getByTestId('results-on-disk')).toHaveCount(0);
    expect(await spilled(page)).toEqual([]);
  });
});
