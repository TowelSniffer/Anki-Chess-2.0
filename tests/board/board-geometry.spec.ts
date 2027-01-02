// Safari and AnkiMobile are the ones to watch here: run this in Docker (npm run test:e2e) for WebKit

import { test, expect, type Page } from '@playwright/test';

// Chessground places pieces and reads taps from a saved copy of the board's position. These
// check that it matches the real board, without waiting for anything to "settle".

async function open(page: Page, boardMode = 'Viewer') {
  await page.addInitScript((boardMode) => {
    (window as any).USER_CONFIG = { timer: 0, mirror: false, playerBars: true, animationTime: 400 };
    (window as any).DEV_OVERRIDES = { boardMode, pgn: '1. e4 e5 2. Nf3 Nc6 *' };
  }, boardMode);
  await page.goto('/?review', { waitUntil: 'commit' });
  await page.waitForFunction(() => !!(window as any).gameStore?.cg);
  await expect(page.locator('#board piece').first()).toBeVisible();
  // Past start-up, so nothing left over from loading can hide a problem
  await page.waitForTimeout(500);
}

/** Furthest any piece is from its square, in px */
const pieceOffset = (page: Page) =>
  page.evaluate(() => {
    const { orientation } = (window as any).gameStore.cg.state;
    const board = document.querySelector('#board cg-board')!.getBoundingClientRect();
    const size = board.width / 8;
    let worst = 0;
    for (const piece of document.querySelectorAll<HTMLElement & { cgKey?: string }>('#board cg-board piece')) {
      if (!piece.cgKey) continue;
      const file = piece.cgKey.charCodeAt(0) - 97;
      const rank = Number(piece.cgKey[1]) - 1;
      const white = orientation === 'white';
      const rect = piece.getBoundingClientRect();
      worst = Math.max(
        worst,
        Math.abs(rect.x - (board.x + (white ? file : 7 - file) * size)),
        Math.abs(rect.y - (board.y + (white ? 7 - rank : rank) * size)),
      );
    }
    return worst;
  });

async function expectTapSelects(page: Page, key: string, isMobile: boolean) {
  const point = await page.evaluate((key) => {
    const piece = [...document.querySelectorAll('#board cg-board piece')].find((el) => (el as any).cgKey === key)!;
    const rect = piece.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }, key);
  if (isMobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect.poll(() => page.evaluate(() => (window as any).gameStore.cg.state.selected)).toBe(key);
}

test('taps land on the right piece after content above moves the board', async ({ page, isMobile }) => {
  await open(page);
  const boardY = () => page.evaluate(() => document.querySelector('#board')!.getBoundingClientRect().y);
  const before = await boardY();
  await page.evaluate(() => {
    const spacer = document.createElement('div');
    spacer.style.height = '80px';
    document.getElementById('chessRs-persistent-root')!.prepend(spacer);
  });
  expect(await boardY()).toBeGreaterThan(before + 20);
  await expectTapSelects(page, 'd2', !!isMobile);
});

test('pieces stay on their squares when the board is resized', async ({ page, isMobile }) => {
  await open(page);
  await page.evaluate(() => document.getElementById('container')!.style.setProperty('--board-size', '250px'));
  await expect.poll(() => pieceOffset(page)).toBeLessThan(1);
  await expectTapSelects(page, 'd2', !!isMobile);
});

test('pieces stay on their squares when the board is resized during a move', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(100); // in the middle of the 400ms animation
  await page.evaluate(() => document.getElementById('container')!.style.setProperty('--board-size', '250px'));
  await expect.poll(() => pieceOffset(page)).toBeLessThan(1);
});

test('the screen size arriving after the card has loaded', async ({ page, isMobile }) => {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 400 });
  await open(page);
  await page.setViewportSize(size);
  await expect.poll(() => pieceOffset(page)).toBeLessThan(1);
  await expectTapSelects(page, 'd2', !!isMobile);
  const gaps = await page.evaluate(() => {
    const board = document.querySelector('#board cg-board')!.getBoundingClientRect();
    const frame = document.querySelector('.board-wrapper')!.getBoundingClientRect();
    return [board.x - frame.x, frame.right - board.right, board.y - frame.y, frame.bottom - board.bottom];
  });
  for (const gap of gaps) expect(Math.abs(gap - gaps[0])).toBeLessThan(1);
});

test('turning the card over', async ({ page, isMobile }) => {
  await open(page, 'Puzzle');
  await page.evaluate(() => (window as any).__ANKI_CHESS_APP__.setBoardMode('Viewer'));
  await expect.poll(() => pieceOffset(page)).toBeLessThan(1);
  await expectTapSelects(page, 'd2', !!isMobile);
});
