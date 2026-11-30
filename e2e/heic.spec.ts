import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests, imageSize } from './helpers';

/**
 * HEIC in the default build, which ships no HEVC decoder of its own: photos
 * open where the browser can decode HEVC (Safari, or WebCodecs in Chrome and
 * Edge on most devices), and elsewhere the page says so as soon as they are
 * added. The Chromium these tests use usually has no HEVC decoder on Linux,
 * so the second case is the one CI sees; the first runs where HEVC is
 * available. The libheif build is tested in heic.libheif.spec.ts, and the
 * decoding itself, against libheif, in src/modules/image/heif.test.ts.
 */
const heic = (name: string) => ({ name, mimeType: 'image/heic', buffer: readFileSync(new URL(`../src/modules/image/fixtures/${name}`, import.meta.url)) });

const browserDecodesHevc = (page: Page) =>
  page.evaluate(async () => {
    if (typeof VideoDecoder === 'undefined') return false;
    return (await VideoDecoder.isConfigSupported({ codec: 'hvc1.1.6.L93.B0', codedWidth: 512, codedHeight: 512 })).supported === true;
  });

test.describe('HEIC photos, default build', () => {
  test('without an HEVC decoder in the browser: a clear notice when added, and a clear reason when run', async ({ page, context }) => {
    const errors = collectErrors(page);
    const external = forbidExternalRequests(page);
    const requested: string[] = [];
    context.on('request', (r) => requested.push(r.url()));
    await page.goto('tools/heic-to-jpg');
    test.skip(await browserDecodesHevc(page), 'This browser decodes HEVC; see the next test.');

    await addFiles(page, [heic('grid.heic')]);
    const notice = page.getByTestId('heic-unsupported');
    await expect(notice).toContainText('This browser can’t open HEIC photos. Safari can, and so can Chrome and Edge');
    await expect(notice).toContainText('Settings → Camera → Formats → Most Compatible');

    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByText(/^grid\.heic: This browser can’t open HEIC photos/)).toBeVisible();
    // No decoder of Unsent's own is fetched.
    expect(requested.filter((u) => u.includes('libheif'))).toEqual([]);
    expect(errors).toEqual([]);
    expect(external).toEqual([]);

    // Other files are unaffected: the notice goes with the HEIC photo.
    await page.getByRole('button', { name: 'Remove grid.heic' }).click();
    await expect(notice).toHaveCount(0);
  });

  test('with an HEVC decoder in the browser: photos open through WebCodecs, upright', async ({ page }) => {
    await page.goto('tools/heic-to-jpg');
    test.skip(!(await browserDecodesHevc(page)), 'This browser has no HEVC decoder (usual for Chromium on Linux).');
    await addFiles(page, [heic('grid.heic')]);
    await expect(page.getByTestId('heic-unsupported')).toHaveCount(0);
    await page.getByRole('button', { name: 'Process' }).click();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download grid.jpg' }).click();
    expect(await imageSize(page, await downloadBytes(await downloading))).toEqual({ width: 96, height: 128, type: 'jpeg' });
  });
});

test.describe('HEIC photos, file info', () => {
  test('“Check if a photo reveals your location” reads camera and GPS from HEIC, without decoding it', async ({ page }) => {
    await page.goto('tools/check-photo-location');
    await addFiles(page, [heic('photo.heic')]);
    await page.getByRole('button', { name: 'Process' }).click();
    const preview = page.getByRole('region', { name: /Preview of/ }).or(page.locator('pre'));
    // CSV: …,camera,taken,orientation,gps_location,colour_profile
    await expect(preview.first()).toContainText('camera,taken,orientation,gps_location,colour_profile');
    await expect(preview.first()).toContainText(/UnsentTestCam,[^,]*,1,true,BT\.709 \/ sRGB/);
  });
});
