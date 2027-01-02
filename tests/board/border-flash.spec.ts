// The flash around the board: red for a wrong move or running out of time, and the colour of the
// score when a puzzle is finished.
import { test, expect, type Page } from '@playwright/test';
import { nextCard, openCard, play, store, type CardOptions } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const start = '[FEN "4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1"]\n[SetUp "1"]\n\n';
const long = `${start}1. e4 e5 2. Ke2 Ke7 3. Kd3 *`;
const short = `${start}1. e4 *`;
const other = '[FEN "6k1/8/8/8/8/8/P7/K7 w - - 0 1"]\n[SetUp "1"]\n\n1. a4 *';

/** Opens a puzzle, and notes the colour of every flash */
async function open(page: Page, options: CardOptions) {
  await page.addInitScript(() => {
    const w = window as any;
    w.flashes = [];
    document.addEventListener('animationstart', (e) => {
      if (!e.animationName.includes('borderFlash')) return;
      const color = getComputedStyle(e.target as Element).getPropertyValue('--border-flash-color');
      w.flashes.push(color.trim());
    });
  });
  await openCard(page, { boardMode: 'Puzzle', ...options });
}

/** The flashes so far, as names of the status colours */
const flashes = (page: Page) =>
  page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const names = ['fail', 'pass', 'perfect'];
    return (window as any).flashes.map((color: string) =>
      names.find((name) => css.getPropertyValue(`--status-${name}`).trim() === color || color.includes(name)),
    );
  });

const wait = (page: Page) => page.waitForTimeout(700); // longer than a flash

test('every wrong move flashes red, a right one does not', async ({ page }) => {
  await open(page, { pgn: long, config: { handicap: 5 } });
  await play(page, 'e1', 'd1');
  await wait(page);
  await play(page, 'e1', 'd1');
  await wait(page);
  expect(await flashes(page)).toEqual(['fail', 'fail']);
  await play(page, 'e2', 'e4');
  await expect.poll(() => store(page, 'currentPathKey')).toBe('1');
  await wait(page);
  expect(await flashes(page)).toEqual(['fail', 'fail']);
});

test('a finished puzzle flashes its score', async ({ page }) => {
  await open(page, { pgn: short, config: { handicap: 1 } });
  await play(page, 'e2', 'e4');
  await wait(page);
  expect(await flashes(page)).toEqual(['perfect']);
});

test('the next card flashes its score too, when it is the same one', async ({ page }) => {
  await open(page, { pgn: short, config: { handicap: 1 } });
  await play(page, 'e2', 'e4');
  await wait(page);
  await nextCard(page, other);
  await expect.poll(() => store(page, 'puzzleScore')).toBe(null);
  await play(page, 'a2', 'a4');
  await expect.poll(() => store(page, 'puzzleScore')).toBe('perfect');
  await wait(page);
  expect(await flashes(page)).toEqual(['perfect', 'perfect']);
});

test('running out of time flashes red', async ({ page }) => {
  await open(page, { pgn: long, config: { timer: 600, timerAdvance: false } });
  await expect.poll(() => flashes(page)).toEqual(['fail']);
});

test('a card that is only looked at does not flash', async ({ page }) => {
  await open(page, { pgn: short, boardMode: 'Viewer' });
  await page.keyboard.press('ArrowRight');
  await wait(page);
  expect(await flashes(page)).toEqual([]);
});
