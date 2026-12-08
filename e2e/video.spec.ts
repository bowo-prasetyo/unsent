import { expect, test, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input, MP4 } from 'mediabunny';
import { addFiles, collectErrors, downloadBytes, forbidExternalRequests } from './helpers';

const fixtures = new URL('../src/modules/video/fixtures/', import.meta.url);
const MIME: Record<string, string> = { mov: 'video/quicktime', mp4: 'video/mp4', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav' };
const clip = (name: string) => ({ name, mimeType: MIME[name.split('.').pop()!]!, buffer: readFileSync(new URL(name, fixtures)) });

/** Everything about a result: its tracks, their formats and packets. */
async function details(bytes: Uint8Array) {
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(bytes) });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const count = async (t: NonNullable<typeof video> | NonNullable<typeof audio>) => {
      let n = 0;
      let end = 0;
      for await (const p of new EncodedPacketSink(t).packets(undefined, undefined, { metadataOnly: true })) {
        n++;
        end = Math.max(end, p.timestamp + p.duration);
      }
      return { packets: n, end: Math.round(end * 100) / 100 };
    };
    return {
      format: (await input.getFormat()).name,
      duration: Math.round((await input.computeDuration()) * 100) / 100,
      video: video ? { codec: await video.getCodec(), width: await video.getDisplayWidth(), height: await video.getDisplayHeight(), rotation: await video.getRotation(), ...(await count(video)) } : null,
      audio: audio ? { codec: await audio.getCodec(), sampleRate: await audio.getSampleRate(), channels: await audio.getNumberOfChannels(), ...(await count(audio)) } : null,
    };
  } finally {
    input.dispose();
  }
}

/** Where ffmpeg is installed (locally, and in CI's check job), it must decode the whole result without a complaint. */
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
function decodesCleanly(bytes: Uint8Array, name: string) {
  if (!hasFfmpeg) return;
  const path = join(mkdtempSync(join(tmpdir(), 'unsent-e2e-')), name);
  writeFileSync(path, bytes);
  const run = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-'], { encoding: 'utf8' });
  expect(run.status).toBe(0);
  expect(run.stderr).toBe('');
}

/** Add the files, choose the tool among those suggested (none on a tool's own page), set it up, run it and download the result. */
async function runTool(page: Page, files: string[], tool: RegExp | null, settings: (page: Page) => Promise<void>, output: string) {
  await addFiles(page, files.map(clip));
  if (tool) await page.getByRole('button', { name: tool }).click();
  await settings(page);
  await page.getByRole('button', { name: /^Process( \d+ files)?$/ }).click();
  await expect(page.getByText('1 file ready')).toBeVisible({ timeout: 30_000 });
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download ${output}` }).click();
  return new Uint8Array(await downloadBytes(await downloading));
}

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

  test('asked not to re-encode, explains why clips with different settings can’t be joined', async ({ page }) => {
    await page.goto('tools/merge-videos');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/video/i);
    await addFiles(page, [clip('clip-1.mp4'), clip('wide.mp4')]);
    await page.getByLabel('When clips differ').selectOption({ label: 'Stop: join only without re-encoding' });
    await page.getByRole('button', { name: 'Process 2 files' }).click();
    await expect(page.getByText(/can’t be joined without re-encoding: “wide\.mp4” is 320×180/)).toBeVisible({ timeout: 20_000 });
  });
});

const keep = async () => undefined;

test.describe('merging videos that differ (re-encoded by the browser)', () => {
  test('another frame size: the picture is re-encoded at the first clip’s size, the sound copied', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    const bytes = await runTool(page, ['clip-1.mp4', 'wide.mp4'], /Merge videos/, keep, 'merged.mp4');
    await expect(page.getByText('The picture was re-encoded (H.264, 160×90) because “wide.mp4” is 320×180 and “clip-1.mp4” is 160×90.')).toBeVisible();
    await expect(page.getByText(/The sound was re-encoded/)).toHaveCount(0);
    const d = await details(bytes);
    expect(d.video).toMatchObject({ codec: 'avc', width: 160, height: 90, rotation: 0, packets: 45 });
    expect(d.audio).toMatchObject({ codec: 'aac', sampleRate: 44100, channels: 1 });
    expect(d.duration).toBeCloseTo(1.5, 1);
    decodesCleanly(bytes, 'wide.mp4');
    expect(errors).toEqual([]);
  });

  test('a sideways clip is turned upright and fitted into the frame', async ({ page }) => {
    await page.goto('./');
    const bytes = await runTool(page, ['clip-1.mp4', 'rotated.mp4'], /Merge videos/, keep, 'merged.mp4');
    await expect(page.getByText(/The picture was re-encoded \(H\.264, 160×90\) because “rotated\.mp4” is turned a different way/)).toBeVisible();
    const d = await details(bytes);
    expect(d.video).toMatchObject({ width: 160, height: 90, rotation: 0, packets: 45 });
    decodesCleanly(bytes, 'rotated.mp4');
  });

  test('other sound: the sound is re-encoded to the first clip’s, the picture copied', async ({ page }) => {
    await page.goto('./');
    const bytes = await runTool(page, ['clip-1.mp4', 'stereo.mp4'], /Merge videos/, keep, 'merged.mp4');
    // This Chromium has no AAC encoder (Chrome on Windows and Mac has): Opus, at its own 48 kHz.
    await expect(page.getByText(/The sound was re-encoded \((AAC|Opus)\) because “stereo\.mp4” has different sound/)).toBeVisible();
    await expect(page.getByText(/The picture was re-encoded/)).toHaveCount(0);
    const d = await details(bytes);
    expect(d.video).toMatchObject({ codec: 'avc', packets: 45 });
    expect(d.audio).toMatchObject({ channels: 1 });
    expect(['aac', 'opus']).toContain(d.audio!.codec);
    // The sound lasts as long as the picture.
    expect(Math.abs(d.audio!.end - 1.5)).toBeLessThan(0.05);
    decodesCleanly(bytes, 'stereo.mp4');
  });

  test('a clip without sound gets silence, so the sound stays in step', async ({ page }) => {
    await page.goto('./');
    const bytes = await runTool(page, ['silent.mp4', 'clip-1.mp4'], /Merge videos/, keep, 'merged.mp4');
    await expect(page.getByText(/The sound was re-encoded .* because “clip-1\.mp4” has sound and “silent\.mp4” has none/)).toBeVisible();
    const d = await details(bytes);
    expect(d.video).toMatchObject({ packets: 45 });
    expect(Math.abs(d.audio!.end - 1.5)).toBeLessThan(0.05);
    decodesCleanly(bytes, 'silent.mp4');
  });
});

test.describe('trimming', () => {
  test('a video, fast: copied from the key frame before, which players skip', async ({ page }) => {
    await page.goto('tools/trim-video');
    const bytes = await runTool(
      page,
      ['long.mp4'],
      null,
      async (p) => {
        await p.getByLabel('Start').fill('1.5');
        await p.getByLabel('End').fill('2.5');
      },
      'long-trimmed.mp4',
    );
    await expect(page.getByText(/The video plays from 0:01\.5, but the file also holds the 0\.5 s before it/)).toBeVisible();
    const d = await details(bytes);
    expect(d.duration).toBeCloseTo(1, 1);
    expect(d.video!.packets).toBe(45);
  });

  test('a video, exact: the picture is re-encoded to start on the frame asked for', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    const bytes = await runTool(
      page,
      ['long.mp4'],
      /Trim video/,
      async (p) => {
        await p.getByLabel('Start').fill('1.5');
        await p.getByLabel('End').fill('2.5');
        await p.getByLabel('Cut').selectOption({ label: 'Exact (re-encodes the picture)' });
      },
      'long-trimmed.mp4',
    );
    await expect(page.getByText('The picture was re-encoded (H.264) to start exactly at 0:01.5; the sound was copied.')).toBeVisible();
    const d = await details(bytes);
    expect(d.video).toMatchObject({ codec: 'avc', packets: 30 });
    expect(d.duration).toBeCloseTo(1, 1);
    decodesCleanly(bytes, 'exact.mp4');
    expect(errors).toEqual([]);
  });

  test('a sound file, with a time typed wrongly first', async ({ page }) => {
    await page.goto('tools/trim-audio');
    await addFiles(page, [clip('tone-1.wav')]);
    await page.getByLabel('Start').fill('half a second');
    await expect(page.getByText('Enter a time such as 1:30 or 90 (seconds), or 1:02:03').first()).toBeVisible();
    await page.getByLabel('Start').fill('0:00.25');
    await page.getByLabel('End').fill('0.75');
    await page.getByRole('button', { name: 'Process' }).click();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download tone-1-trimmed.wav' }).click();
    const d = await details(new Uint8Array(await downloadBytes(await downloading)));
    expect(d).toMatchObject({ format: 'WAVE', duration: 0.5 });
  });
});

test.describe('sound', () => {
  test('extracts the sound of a video, as M4A', async ({ page }) => {
    await page.goto('./');
    const bytes = await runTool(page, ['clip-2.mp4'], /Extract audio/, keep, 'clip-2.m4a');
    await expect(page.locator('audio.audio-preview')).toBeVisible();
    const d = await details(bytes);
    expect(d.video).toBeNull();
    expect(d.audio).toMatchObject({ codec: 'aac' });
    expect(d.duration).toBeCloseTo(1.5, 1);
  });

  test('joins MP3s losslessly, and MP3s that differ into an M4A', async ({ page }) => {
    await page.goto('./');
    const same = await runTool(page, ['tone-1.mp3', 'tone-2.mp3'], /Merge audio files/, keep, 'merged-audio.mp3');
    expect(await details(same)).toMatchObject({ format: 'MP3', audio: { codec: 'mp3' } });
    await expect(page.getByText(/was re-encoded/)).toHaveCount(0);

    await page.getByRole('button', { name: 'Clear all' }).click();
    // The tool stays chosen after clearing the files.
    const differ = await runTool(page, ['tone-1.mp3', 'tone-48k.mp3'], null, keep, 'merged-audio.m4a');
    await expect(page.getByText('Saved as M4A: browsers can’t write MP3 files, and the sound had to be re-encoded.')).toBeVisible();
    const d = await details(differ);
    expect(d.format).toBe('MP4');
    expect(['aac', 'opus']).toContain(d.audio!.codec);
    expect(Math.abs(d.audio!.end - 1.5)).toBeLessThan(0.08);
    decodesCleanly(differ, 'differ.m4a');
  });
});
