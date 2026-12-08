import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { BufferSource, EncodedPacketSink, Input, MP4 } from 'mediabunny';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests } from './helpers';

const fixtures = new URL('../src/modules/video/fixtures/', import.meta.url);
const clip = (name: string) => ({
  name,
  mimeType: name.endsWith('.mov') ? 'video/quicktime' : 'video/mp4',
  buffer: readFileSync(new URL(name, fixtures)),
});

async function inspect(bytes: Uint8Array) {
  const input = new Input({ formats: [MP4], source: new BufferSource(bytes) });
  try {
    const video = (await input.getPrimaryVideoTrack())!;
    let packets = 0;
    for await (const _ of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) packets++;
    return { duration: await input.computeDuration(), codec: video.codec, packets };
  } finally {
    input.dispose();
  }
}

async function storeResultsOnDiskAlways(page: Page) {
  await page.goto('library');
  await page.getByLabel('Save results in this browser’s storage').selectOption({ label: 'Always' });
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
    .toBe('always');
}

async function mergeAndDownload(page: Page) {
  await addFiles(page, [clip('clip-1.mp4'), clip('clip-2.mp4')]);
  await page.getByRole('button', { name: /Merge videos/ }).click();
  await page.getByRole('button', { name: 'Process 2 files' }).click();
  await expect(page.getByText('1 file ready')).toBeVisible({ timeout: 20_000 });
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download merged.mp4' }).click();
  return downloadBytes(await downloading);
}

test.describe('merging videos', () => {
  test('joins MP4 clips in the browser, without re-encoding, and plays the result', async ({ page }) => {
    const errors = collectErrors(page);
    const external = forbidExternalRequests(page);
    await page.goto('./');
    const bytes = await mergeAndDownload(page);
    expect(await inspect(bytes)).toEqual({ duration: 2.5, codec: 'avc', packets: 75 });
    await expect(page.locator('video.video-preview')).toBeVisible();
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('writes the video to disk when results are stored in the browser', async ({ page }) => {
    const errors = collectErrors(page);
    await storeResultsOnDiskAlways(page);
    await page.goto('./');
    const bytes = await mergeAndDownload(page);
    await expect(page.getByTestId('results-on-disk')).toBeVisible();
    expect(await inspect(bytes)).toEqual({ duration: 2.5, codec: 'avc', packets: 75 });
    expect(errors).toEqual([]);
  });

  test('explains why clips with different settings can’t be joined', async ({ page }) => {
    await page.goto('tools/merge-videos');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/video/i);
    await addFiles(page, [clip('clip-1.mp4'), clip('wide.mp4')]);
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    await expect(page.getByText(/can’t be joined without re-encoding: “wide\.mp4” is 320×180/)).toBeVisible({ timeout: 20_000 });
  });
});
