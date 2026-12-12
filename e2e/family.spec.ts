import { expect, test, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { addFiles, collectErrors } from './helpers';

// Handoffs between the family's apps (src/family/handoff.ts). The test build sets the family's origin
// to this server, so the buttons show; the other app's side is played by a page of the same origin.

/** In `page`, ask on `channel` for the file handed over under `token`, as the receiving app does. */
const askFor = (page: Page, channel: string, token: string) =>
  page.evaluate(
    ([channel, token]: [string, string]) =>
      new Promise<{ name: string; text: string } | null>((resolve) => {
        const ch = new BroadcastChannel(channel);
        const timer = setTimeout(() => resolve(null), 5000);
        ch.onmessage = async ({ data }) => {
          if (data?.token !== token) return;
          clearTimeout(timer);
          resolve({ name: data.name ?? data.file.name, text: await data.file.text() });
        };
        ch.postMessage({ want: token });
      }),
    [channel, token] as [string, string],
  );

const word = () =>
  Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8('<w:document/>') }));

test.describe('the family', () => {
  test('a file handed over by Unsaid is added, and the address forgets the token', async ({ page, context }) => {
    const errors = collectErrors(page);
    // Unsaid's side: a page holding the file, answering on Unsent's channel.
    const unsaid = await context.newPage();
    await unsaid.goto('./');
    await unsaid.evaluate(() => {
      const ch = new BroadcastChannel('unsent-tabs');
      ch.onmessage = ({ data }) => {
        if (data?.want === 'token-123456') ch.postMessage({ token: 'token-123456', file: new File(['id,name\n1,Ada\n'], 'people.csv', { type: 'text/csv' }), name: 'people.csv' });
      };
    });
    await page.goto('./#receive=token-123456');
    await expect(page.getByRole('list', { name: 'Selected files' }).getByText('people.csv')).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
    expect(errors).toEqual([]);
  });

  test('a handoff that never arrives says so', async ({ page }) => {
    await page.goto('./#receive=token-nobody-sends');
    await expect(page.getByText('The file couldn’t be brought over from the other app')).toBeVisible({ timeout: 10_000 });
  });

  test('a Word document offers Intact, and is handed over to it', async ({ page, context }) => {
    await page.goto('./');
    await addFiles(page, [{ name: 'letter.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: word() }]);
    const note = page.getByTestId('intact-note');
    await expect(note).toContainText('letter.docx is a Word document');
    await expect(note.getByRole('link', { name: 'Intact' })).toHaveAttribute('href', 'http://localhost:4173/intact/');
    const [tab] = await Promise.all([context.waitForEvent('page'), note.getByRole('button', { name: 'Edit in Intact' }).click()]);
    const token = /^http:\/\/localhost:4173\/intact\/#\/\?receive=([\w-]+)$/.exec(tab.url())?.[1];
    expect(token).toBeTruthy();
    // Intact's side, on its own channel, as its start page asks (bowo-prasetyo/intact, src/tabs.js).
    const got = await askFor(tab, 'intact-tabs', token!);
    expect(got?.name).toBe('letter.docx');
  });

  test('a ZIP that is not a Word document offers nothing', async ({ page }) => {
    await page.goto('./');
    await addFiles(page, [{ name: 'photos.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'a.txt': strToU8('a') })) }]);
    await expect(page.getByTestId('intact-note')).toHaveCount(0);
  });

  test('a JSON result opens in Unsaid’s JSON formatter', async ({ page, context }) => {
    await page.goto('tools/csv-to-json');
    await addFiles(page, [{ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from('id,name\n00123,Ada\n') }]);
    await page.getByRole('button', { name: 'Process', exact: true }).click();
    await expect(page.getByTestId('results-heading')).toContainText('1 file ready');
    await expect(page.getByTestId('unsaid-note')).toContainText('Unsaid’s JSON formatter');
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Open in Unsaid' }).click()]);
    const token = /^http:\/\/localhost:4173\/unsaid\/json-formatter#receive=([\w-]+)$/.exec(tab.url())?.[1];
    expect(token).toBeTruthy();
    const got = await askFor(tab, 'unsaid-tabs', token!);
    expect(got?.name).toBe('people.json');
    expect(JSON.parse(got!.text)).toEqual([{ id: '00123', name: 'Ada' }]);
  });

  test('a text result opens in Plumb, the family’s text editor', async ({ page, context }) => {
    await page.goto('tools/csv-to-json');
    await addFiles(page, [{ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from('id,name\n00123,Ada\n') }]);
    await page.getByRole('button', { name: 'Process', exact: true }).click();
    await expect(page.getByTestId('unsaid-note')).toContainText('“Open in Plumb” opens it in Plumb');
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Open in Plumb' }).click()]);
    const token = /^http:\/\/localhost:4173\/plumb\/#\/\?receive=([\w-]+)$/.exec(tab.url())?.[1];
    expect(token).toBeTruthy();
    const got = await askFor(tab, 'plumb-tabs', token!);
    expect(got?.name).toBe('people.json');
  });

  test('the footer links to Instruments, the page of all the apps', async ({ page }) => {
    await page.goto('./');
    const link = page.locator('.site-footer').getByRole('link', { name: 'Instruments, all apps by Bowo Prasetyo' });
    await expect(link).toHaveAttribute('href', 'https://bowo-prasetyo.github.io/projects/');
    await expect(link.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  test('the link to Instruments follows the reader\'s language', async ({ page }) => {
    const link = page.locator('.site-footer a.instruments');
    for (const [path, href] of [
      ['./', 'https://bowo-prasetyo.github.io/projects/'],
      ['id/', 'https://bowo-prasetyo.github.io/projects/id/'],
      ['ja/', 'https://bowo-prasetyo.github.io/projects/ja/'],
    ] as const) {
      await page.goto(path);
      await expect(link, path).toHaveAttribute('href', href);
    }
    // Choosing a language on an English page changes it without a reload.
    await page.goto('./');
    await page.locator('.language-menu select').selectOption('ja');
    await expect(link).toHaveAttribute('href', 'https://bowo-prasetyo.github.io/projects/ja/');
  });

  test('the library says clearing the shared site’s data removes what all four apps keep', async ({ page }) => {
    await page.goto('library');
    await expect(page.getByTestId('shared-site-note')).toContainText('Unsent shares its web address with Unsaid, Intact and Plumb');
  });
});
