import { test, expect } from '@playwright/test';
import { REQUIRED_BRIDGE_VERSION } from '../../src/utils/toolkit/addonBridge';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

test('a new engine is selected, so browsing sets its path and not the last one', async ({ page }) => {
  await page.route('/', async (route) => {
    const body = await (await route.fetch()).text();
    await route.fulfill({
      contentType: 'text/html',
      body: body.replace('id="chessRs-root"', 'id="chessRs-root" data-mode="addon-general-settings"'),
    });
  });
  await page.addInitScript((version) => {
    const w = window as any;
    w.ANKI_CHESS_BRIDGE_VERSION = version;
    w.__ADDON_CONFIG_STATE__ = { blacklist: [], engines: [{ name: 'Old', path: '/old' }] };
    w.sent = [];
    w.pycmd = (cmd: string) => w.sent.push(cmd);
  }, REQUIRED_BRIDGE_VERSION);
  page.on('dialog', (dialog) => dialog.accept('New'));
  await page.goto('/');

  await page.getByRole('button', { name: 'Local Engines' }).click();
  const row = page.locator('.control-group').filter({ hasText: 'Select Engine' });
  await row.locator('button.icon-action').first().click();
  await expect(page.locator('input[type="text"]').first()).toHaveValue(''); // the new one, not /old

  await page.locator('button[title^="Browse"]').first().click();
  await page.evaluate(() => (window as any).receiveBrowsePath('/new'));
  await expect(page.locator('input[type="text"]').first()).toHaveValue('/new');
  await page.getByRole('button', { name: 'Save' }).click();
  const saved = await page.evaluate(() => {
    const cmd = (window as any).sent.find((c: string) => c.startsWith('chessRs:saveAddonSettings:'));
    return JSON.parse(cmd.slice('chessRs:saveAddonSettings:'.length)).engines.map((e: any) => [e.name, e.path]);
  });
  expect(saved).toEqual([['Old', '/old'], ['New', '/new']]);
});
