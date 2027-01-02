import { test, expect } from '@playwright/test';
import { openCard, turnEngineOn } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

for (const how of ['removed', 'emptied'])
  test(`the engine stops when Anki wipes the page under the app (root ${how})`, async ({ page }) => {
    await openCard(page, { pgn: '1. e4 e5 2. Nf3 *', engine: [{ score: 'cp 35', pv: 'd2d4' }] });
    await turnEngineOn(page);
    await expect
      .poll(() => page.evaluate(() => (window as any).gameStore.engineStore.isThinking))
      .toBe(true);

    const result = await page.evaluate(async (how) => {
      const w = window as any;
      const old = w.gameStore;
      const root = document.getElementById('chessRs-persistent-root')!;
      w.engineLog = [];
      if (how === 'removed') root.remove();
      else root.innerHTML = '';
      await new Promise((resolve) => setTimeout(resolve, 50));
      const stopped = w.engineLog.includes('stop') && !old.engineStore.enabled;

      w.mountChess(); // the next card
      const { engineStore } = w.gameStore;
      return { stopped, newApp: w.gameStore !== old, enabled: engineStore.enabled };
    }, how);
    expect(result).toEqual({ stopped: true, newApp: true, enabled: false });
    await expect(page.locator('#board piece').first()).toBeVisible();
  });
