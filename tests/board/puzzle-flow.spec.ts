// What plays out after a move in a puzzle: the wrong move taken back, the answer shown, the
// opponent's reply. And that none of it is left over when the card changes half way.
import { test, expect, type Page } from '@playwright/test';
import { clickSquare, nextCard, openCard, pieces, play, showBack, store } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const start = '[FEN "4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1"]\n[SetUp "1"]\n\n';
const long = `${start}1. e4 e5 2. Ke2 Ke7 3. Kd3 *`;
const short = `${start}1. e4 *`;
const blunder = `${start}1. Kd2 (1. e4 $4 e5 2. Ke2) 1... e5 *`;
const other = '[FEN "6k1/8/8/8/8/8/P7/K7 w - - 0 1"]\n[SetUp "1"]\n\n1. a4 Kf7 2. Kb2 *';

const path = (page: Page) => store(page, 'currentPathKey');
const score = (page: Page) => store(page, 'puzzleScore');
const clock = (page: Page) =>
  page.evaluate(() => {
    const { isRunning, remainingTime, visible } = (window as any).gameStore.timerStore;
    return { isRunning, remainingTime, visible };
  });
const settled = async (page: Page) => {
  await page.waitForTimeout(900);
  const { board, game } = await pieces(page);
  expect(board).toBe(game);
};

// --- The sequence ---

test('a right move is answered', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long });
  await play(page, 'e2', 'e4');
  await expect.poll(() => path(page)).toBe('1');
  await settled(page);
});

test('a forgiven mistake is taken back, a failing one shows the answer and the reply', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long, config: { handicap: 1 } });
  await play(page, 'e1', 'd1');
  await settled(page);
  expect(await path(page)).toBe('');
  await play(page, 'e1', 'd1');
  await expect.poll(() => path(page)).toBe('1');
  await settled(page);
  // The count starts again with each move to find
  expect(await store(page, 'mistakesOnMove')).toBe(0);
  await play(page, 'e1', 'd1');
  await settled(page);
  expect(await path(page)).toBe('1');
});

test('a move made while a wrong one is being taken back does not upset the board', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long, config: { handicap: 3 } });
  await play(page, 'e1', 'd1');
  await page.waitForTimeout(80);
  await play(page, 'e2', 'e4'); // put back
  await settled(page);
  expect(await path(page)).toBe('');
  await play(page, 'e2', 'e4');
  await expect.poll(() => path(page)).toBe('1');
});

test('View Solution in the middle of a wrong move', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long, config: { handicap: 3 } });
  await play(page, 'e1', 'd1');
  await page.locator('button[title="View Solution"]').click();
  await expect.poll(() => path(page)).toBe('4');
  await settled(page);
});

test('going back to an earlier move while a wrong one is being taken back', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long, config: { handicap: 0 } });
  await play(page, 'e2', 'e4');
  await expect.poll(() => path(page)).toBe('1');
  await settled(page);
  await play(page, 'e1', 'd1');
  await page.locator('.move[data-path-key="0"]').click();
  await expect.poll(() => path(page)).toBe('');
  await settled(page);
  expect(await path(page)).toBe(''); // and the answer isn't played from here
});

// --- Nothing is left over ---

for (const [name, from, to] of [['wrong', 'e1', 'd1'], ['right', 'e2', 'e4']])
  test(`the next card, just after a ${name} move`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: long });
    await play(page, from, to);
    await page.waitForTimeout(80);
    await nextCard(page, other);
    await settled(page);
    expect(await path(page)).toBe('');
    await clickSquare(page, 'a4'); // a single click: only the pawn can go there
    await expect.poll(() => path(page)).toBe('1');
  });

test('single clicks work on the back, and on the next card, after a puzzle is solved', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: short });
  await play(page, 'e2', 'e4');
  await expect.poll(() => store(page, 'isPuzzleComplete')).toBe(true);
  await showBack(page);
  await clickSquare(page, 'e5'); // only the pawn can go there
  await expect.poll(() => path(page)).toBe('1');
  await nextCard(page, other);
  await settled(page);
  await clickSquare(page, 'a4');
  await expect.poll(() => path(page)).toBe('1');
});

for (const storePgnPath of [true, false])
  test(`the back shows the position the moves are at, storePgnPath ${storePgnPath}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: short, config: { storePgnPath } });
    await play(page, 'e2', 'e4');
    await expect.poll(() => store(page, 'isPuzzleComplete')).toBe(true);
    await showBack(page);
    await settled(page);
    expect(await path(page)).toBe(storePgnPath ? '0' : '');
  });

test('the back, just after a wrong move', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long, config: { handicap: 3 } });
  await play(page, 'e1', 'd1');
  await page.waitForTimeout(80);
  await showBack(page);
  await settled(page);
});

// --- Scoring ---

test('failing counts at once, before the answer has played', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long, config: { handicap: 0 } });
  await play(page, 'e1', 'd1');
  await page.waitForTimeout(80);
  await showBack(page);
  await settled(page);
  expect(await score(page)).toBe('fail');
});

for (const strictScoring of [true, false])
  test(`time runs out and turns the card, strictScoring ${strictScoring}`, async ({ page }) => {
    await openCard(page, {
      boardMode: 'Puzzle',
      pgn: short,
      config: { timer: 400, strictScoring, autoAdvance: true, timerAdvance: true },
    });
    await expect.poll(() => store(page, 'boardMode')).toBe('Viewer');
    expect(await score(page)).toBe(strictScoring ? 'fail' : null);
  });

test('the fail from View Solution is kept for the back side', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: short });
  await page.locator('button[title="View Solution"]').click();
  await expect.poll(() => store(page, 'isPuzzleComplete')).toBe(true);
  expect(await score(page)).toBe('fail');
  expect(await page.evaluate(() => sessionStorage.getItem('chess_puzzle_score'))).toBe('fail');
});

test('playing a move marked as a blunder fails the puzzle', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: blunder, config: { acceptVariations: true, handicap: 3 } });
  await play(page, 'e2', 'e4');
  await expect.poll(() => score(page)).toBe('fail');
  await expect.poll(() => path(page)).toBe('0,v,0,1'); // and the line goes on
});

test('the first score stands when the puzzle is restarted', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: short, config: { handicap: 0 } });
  await play(page, 'e1', 'd1');
  await expect.poll(() => store(page, 'isPuzzleComplete')).toBe(true);
  await page.evaluate(() => (window as any).gameStore.reset());
  await settled(page);
  await play(page, 'e2', 'e4');
  await expect.poll(() => store(page, 'isPuzzleComplete')).toBe(true);
  expect(await score(page)).toBe('fail');
});

// --- The clock ---

for (const playBothSides of [true, false])
  test(`the clock stops when the puzzle is solved, playBothSides ${playBothSides}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: short, config: { timer: 1500, playBothSides } });
    await play(page, 'e2', 'e4');
    await expect.poll(() => score(page)).toBe('perfect');
    await page.waitForTimeout(1700);
    expect(await store(page, 'finishedClock')).toBeGreaterThan(0);
    expect((await clock(page)).isRunning).toBe(false);
  });

for (const playBothSides of [true, false])
  test(`autoAdvance turns the card when it is solved, playBothSides ${playBothSides}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: short, config: { autoAdvance: true, playBothSides } });
    await play(page, 'e2', 'e4');
    await expect.poll(() => store(page, 'boardMode')).toBe('Viewer');
  });

test('the increment stays with the card it was earned on', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long, config: { timer: 20000, increment: 9000 } });
  await play(page, 'e2', 'e4');
  await page.waitForTimeout(80);
  await nextCard(page, other);
  await page.waitForTimeout(800);
  const { remainingTime, isRunning } = await clock(page);
  expect(remainingTime).toBeLessThan(20000);
  expect(isRunning).toBe(true);
});

test('the clock waits while a wrong move is taken back', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: long, config: { timer: 20000, handicap: 3, animationTime: 600 } });
  await play(page, 'e1', 'd1');
  await page.waitForTimeout(100);
  const before = await clock(page);
  await page.waitForTimeout(200);
  expect(await clock(page)).toEqual(before);
  await expect.poll(async () => (await clock(page)).isRunning).toBe(true);
});
