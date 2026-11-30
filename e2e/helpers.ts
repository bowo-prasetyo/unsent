import { expect, type Download, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';

export async function makePdf(pages: number, width = 300): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([width + i, 400]);
  doc.setTitle(`Doc with ${pages} pages`);
  return Buffer.from(await doc.save());
}

/** Encode an image in the browser itself, so fixtures need no native image libraries. */
export async function makeImage(page: Page, width: number, height: number, type: 'image/png' | 'image/jpeg'): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ({ width, height, type }) => {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, width, height);
      g.addColorStop(0, '#2f5bd3');
      g.addColorStop(1, '#f5a623');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width / 4, height / 4); // marks the top-left corner
      const blob = await canvas.convertToBlob({ type, quality: 0.95 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (const b of bytes) s += String.fromCharCode(b);
      return btoa(s);
    },
    { width, height, type },
  );
  return Buffer.from(base64, 'base64');
}

/** Decode image bytes in the browser and return its displayed size. */
export async function imageSize(page: Page, bytes: Uint8Array): Promise<{ width: number; height: number; type: string }> {
  return page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const blob = new Blob([bytes]);
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const head = String.fromCharCode(...bytes.subarray(0, 12));
    const type = head.startsWith('RIFF') ? 'webp' : bytes[0] === 0xff ? 'jpeg' : head.includes('PNG') ? 'png' : 'other';
    return { width: bmp.width, height: bmp.height, type };
  }, Buffer.from(bytes).toString('base64'));
}

export async function downloadBytes(download: Download): Promise<Buffer> {
  const path = await download.path();
  return readFile(path);
}

/** Fail the test if the page talks to any origin other than its own. */
export function forbidExternalRequests(page: Page): string[] {
  const external: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    // The two test builds (playwright.config.ts) are served from these.
    if (!['blob:', 'data:'].includes(url.protocol) && !['localhost:4173', 'localhost:4174'].includes(url.host)) external.push(req.url());
  });
  return external;
}

export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return errors;
}

export async function addFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  await page.getByTestId('file-input').first().setInputFiles(files);
  await expect(page.getByRole('list', { name: 'Selected files' }).getByRole('listitem')).toHaveCount(files.length);
}
