import { expect, test } from '@playwright/test';
import { forbidExternalRequests } from './helpers';

test.describe('privacy', () => {
  test('the default build counts nothing, and its Privacy page says so', async ({ page }) => {
    const external = forbidExternalRequests(page);
    await page.goto('./');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click();
    await expect(page).toHaveURL(/\/unsent\/privacy$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy');
    await expect(page.getByTestId('counts-none')).toHaveText('This copy of Unsent counts nothing: it sends no request to any other site.');
    await expect(page.getByTestId('counts-switch')).toHaveCount(0);
    // The policy still allows its own site only.
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toContain("connect-src 'self';");
    // A few more pages, then nothing has gone anywhere else.
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Library' }).click();
    await page.goto('tools/merge-pdf');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(external).toEqual([]);
  });

  test('the Privacy page is pre-rendered, with its own canonical address', async ({ request }) => {
    const res = await request.get('privacy');
    expect(res.ok()).toBe(true);
    const html = await res.text();
    expect(html).toContain('<title>Privacy | Unsent</title>');
    expect(html).toMatch(/<link rel="canonical" href="[^"]*\/unsent\/privacy"/);
  });
});
