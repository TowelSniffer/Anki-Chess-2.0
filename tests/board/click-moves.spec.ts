// What a click on a square plays. The rules by themselves are in logic/click-move.spec.ts.
import { test, expect, type Page } from '@playwright/test';
import { clickSquare, openCard, play, store, turnEngineOn } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const setUp = (fen: string) => `[FEN "${fen}"]\n[SetUp "1"]\n\n`;
// Both knights and the king can go to d2
const knights = setUp('4k3/8/8/8/8/5N2/8/1N2K2R w K - 0 1');
const pawn = setUp('4k3/P7/8/8/8/8/8/4K2R w K - 0 1');

/** The move on the board, once a click has had time to do something */
const played = async (page: Page) => {
  await page.waitForTimeout(250);
  return page.evaluate(() => {
    const move = (window as any).gameStore.currentMove;
    return move && move.from + move.to + (move.promotion ?? '');
  });
};

async function tap(page: Page, square: string) {
  const box = (await page.locator('#board').boundingBox())!; // White at the bottom
  const x = box.x + (box.width / 8) * ('abcdefgh'.indexOf(square[0]) + 0.5);
  await page.touchscreen.tap(x, box.y + (box.height / 8) * (8 - +square[1] + 0.5));
}

test('a selected piece goes to the square, whatever the arrows say', async ({ page }) => {
  await openCard(page, { pgn: `${knights}1. Nbd2 *` });
  await play(page, 'f3', 'd2');
  expect(await played(page)).toBe('f3d2');
});

test('a click on an arrow plays its move, the main line first', async ({ page }) => {
  await openCard(page, { pgn: `${knights}1. Nbd2 (1. Nfd2) (1. Rh2) *`, config: { singleClickMove: false } });
  await clickSquare(page, 'd2');
  expect(await played(page)).toBe('b1d2');
  await page.evaluate(() => (window as any).gameStore.reset());
  await clickSquare(page, 'h2');
  expect(await played(page)).toBe('h1h2');
});

test('another piece being selected does not get in the way', async ({ page }) => {
  await openCard(page, { pgn: `${knights}1. Nbd2 *` });
  await play(page, 'h1', 'd2'); // the rook can't go there
  expect(await played(page)).toBe('b1d2');
});

for (const singleClickMove of [true, false])
  test(`a square one piece can go to, singleClickMove ${singleClickMove}`, async ({ page }) => {
    await openCard(page, { pgn: `${knights}*`, config: { singleClickMove } });
    await clickSquare(page, 'd2'); // three can
    expect(await played(page)).toBeNull();
    await clickSquare(page, 'h5');
    expect(await played(page)).toBe(singleClickMove ? 'h1h5' : null);
  });

for (const singleClickMove of [true, false])
  test(`the engine picks between several, singleClickMove ${singleClickMove}`, async ({ page }) => {
    const engine = [
      { score: 'cp 300', pv: 'h1h8' },
      { score: 'cp 200', pv: 'f3d2' },
      { score: 'cp 100', pv: 'b1d2' },
    ];
    await openCard(page, { pgn: `${knights}*`, engine, config: { singleClickMove, analysisLines: 3 } });
    await turnEngineOn(page);
    await expect.poll(async () => ((await store(page, 'systemShapes')) as any[]).length).toBeGreaterThan(2);
    await clickSquare(page, 'd2');
    expect(await played(page)).toBe('f3d2'); // its arrows can always be clicked
  });

test('an arrow that promotes plays the promotion it stands for', async ({ page }) => {
  await openCard(page, { pgn: `${pawn}1. a8=N *` });
  await clickSquare(page, 'a8');
  expect(await played(page)).toBe('a7a8N');
});

test('a pawn about to promote, and a click on another square of the last rank', async ({ page }) => {
  await openCard(page, { pgn: `${pawn}*` });
  await play(page, 'a7', 'h8'); // only the rook can go there
  expect(await played(page)).toBe('h1h8');
});

for (const hasTouch of [false, true])
  test(`a square only a promoting pawn can go to opens the picker, touch ${hasTouch}`, async ({ browser }) => {
    const context = await browser.newContext({ hasTouch });
    const page = await context.newPage();
    await openCard(page, { boardMode: 'Puzzle', pgn: `${pawn}1. a8=N Kd7 2. Kd2 *`, config: { timer: 20000 } });
    await page.waitForTimeout(300); // for the clock to start
    const click = (square: string) => (hasTouch ? tap(page, square) : clickSquare(page, square));
    const picker = page.locator('#promoteButtonsContainer');
    const clockRuns = () => page.evaluate(() => (window as any).gameStore.timerStore.isRunning);

    await click('a8');
    await expect(picker).toBeVisible();
    await page.waitForTimeout(250);
    await expect(picker).toBeVisible(); // the end of the tap doesn't land on what is behind it
    expect(await clockRuns()).toBe(false);
    await page.locator('#overlay').click({ position: { x: 5, y: 5 } });
    await expect(picker).toHaveCount(0);
    expect(await clockRuns()).toBe(true);

    await click('a8');
    await page.locator('button[aria-label="Promote to Knight"]').click();
    await expect.poll(() => store(page, 'currentPathKey')).toBe('1');
    expect(await store(page, 'mistakes')).toBe(0);
    await context.close();
  });

test('on a puzzle, arrows are not clickable and the opponent cannot be moved', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: `${knights}1. Nbd2 Kd7 2. Rh7+ *`, config: { animationTime: 600 } });
  await clickSquare(page, 'd2');
  expect(await played(page)).toBeNull();
  await play(page, 'b1', 'd2');
  await clickSquare(page, 'f8'); // only Black's king can, and it is about to move
  expect(await played(page)).toBe('b1d2');
});

test('taps', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true });
  const page = await context.newPage();
  await openCard(page, { pgn: `${knights}1. Nbd2 *` });
  await tap(page, 'f3');
  await tap(page, 'd2');
  expect(await played(page)).toBe('f3d2');
  await page.evaluate(() => (window as any).gameStore.reset());
  await tap(page, 'd2');
  expect(await played(page)).toBe('b1d2');
  await context.close();
});
