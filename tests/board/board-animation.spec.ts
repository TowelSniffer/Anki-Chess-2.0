// How the pieces get to a new position, and what is heard. See boardTrace.ts for the notation.
import { test, expect, type Page } from '@playwright/test';
import { clickSquare, openCard, pieces, play, store, type CardOptions } from '../support/card';
import { takeTrace, traceBoard } from '../support/boardTrace';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const setUp = (fen: string) => `[FEN "${fen}"]\n[SetUp "1"]\n\n`;
// Castling both ways, a promotion that captures, and en passant
const line = `${setUp('3rk2r/2P1p1pp/8/3P4/8/8/4P2P/R3K2R b KQk - 0 1')}1... O-O (1... e6 2. dxe6) 2. cxd8=Q Rxd8 3. O-O-O e5 4. dxe6 Kh8 *`;
const free = `${setUp('4k3/2P5/8/3Pp3/8/8/4P2P/R3K2R w KQ e6 0 1')}1. h3 *`;

async function open(page: Page, options: CardOptions) {
  await openCard(page, { ...options, config: { muteAudio: false, ...options.config } });
  await page.waitForTimeout(300);
  await traceBoard(page);
}

/** Runs code on the store (as `g`) and returns what the board did; it must end up in the right position */
async function trace(page: Page, code?: string) {
  if (code) await page.evaluate((code) => new Function('g', code)((window as any).gameStore), code);
  const trace = await takeTrace(page);
  const { board, game } = await pieces(page);
  expect(board).toBe(game);
  return trace;
}

async function drag(page: Page, from: string, to: string) {
  const box = (await page.locator('#board').boundingBox())!; // White at the bottom
  const at = (square: string) =>
    [
      box.x + (box.width / 8) * ('abcdefgh'.indexOf(square[0]) + 0.5),
      box.y + (box.height / 8) * (8 - +square[1] + 0.5),
    ] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps: 5 });
  await page.waitForTimeout(40);
  await page.mouse.up();
}

test('a step forward is played as the move it is, a step back as its reverse', async ({ page }) => {
  await open(page, { pgn: line });
  const steps = [
    { forward: ['e8-g8 h8-f8', '♪castle'], back: ['f8-h8 g8-e8', '♪move'] },
    // The pawn slides, then becomes the queen; going back it is a pawn before it slides
    { forward: ['c7-d8 xd8', '♪promote', 'xd8'], back: ['xd8', 'd8-c7', '♪move'] },
    { forward: ['f8-d8 xd8', '♪capture'], back: ['d8-f8', '♪move'] },
    { forward: ['a1-d1 e1-c1', '♪castle'], back: ['c1-e1 d1-a1', '♪move'] },
    { forward: ['e7-e5', '♪move'], back: ['e5-e7', '♪move'] },
    { forward: ['d5-e6', '♪capture'], back: ['e6-d5', '♪move'] },
    { forward: ['g8-h8', '♪move'], back: ['h8-g8', '♪move'] },
  ];
  for (const { forward } of steps) expect(await trace(page, 'g.next()')).toEqual(forward);
  expect(await trace(page, 'g.next()')).toEqual([]);
  for (const { back } of steps.toReversed()) expect(await trace(page, 'g.prev()')).toEqual(back);
  expect(await trace(page, 'g.prev()')).toEqual([]);
});

test('a jump slides everything to its new place', async ({ page }) => {
  await open(page, { pgn: line });
  expect(await trace(page, 'g.last()')).toEqual(['a1-d1 d5-e6 e1-c1 e8-h8 xc7 xe7 xh8', '♪move']);
  expect(await trace(page, 'g.pgnPath = [0, "v", 0, 1]')).toEqual(['c1-e1 d1-a1 h8-e8', '♪move']);
});

test('leaving a promotion before the pawn has become a queen', async ({ page }) => {
  await open(page, { pgn: line });
  await trace(page, 'g.next()');
  const promotion = ['c7-d8 xd8', '♪promote'];
  const then = (code: string) => trace(page, `g.next(); setTimeout(() => ${code}, 30)`);
  expect(await then('g.prev()')).toEqual([...promotion, 'd8-c7', '♪move']);
  expect(await then('g.next()')).toEqual([...promotion, 'f8-d8 xd8', '♪capture']);
  await trace(page, 'g.pgnPath = [0]');
  expect(await then('g.reset()')).toEqual([...promotion, 'd8-c7 f8-d8 f8-h8 g8-e8', '♪move']);
});

test('deleting moves and opening chapters puts the position there at once', async ({ page }) => {
  await open(page, { pgn: `[Event "a"]\n\n1. e4 e5 2. Nf3 *\n\n[Event "b"]\n\n1. d4 d5 *` });
  await trace(page, 'g.last()');
  expect(await trace(page, 'g.deleteMove([2])')).toEqual([]);
  expect(await trace(page, 'g.chapters.open(1)')).toEqual([]);
  expect(await trace(page, 'g.chapters.open(0)')).toEqual([]);
  expect(await store(page, 'currentPathKey')).toBe('1');
  expect(await trace(page, 'g.prev()')).toEqual(['e5-e7', '♪move']);
  expect(await trace(page, 'g.chapters.addFromMove(g.getMoveByPath([0]), true)')).toEqual([]);
  expect(await store(page, 'currentPathKey')).toBe('0');
});

test('moves made by the user', async ({ page }) => {
  await open(page, { pgn: free, config: { singleClickMove: true } });
  for (const [from, to, slides, sound] of [
    ['e2', 'e4', 'e2-e4', '♪move'],
    ['d5', 'e6', 'd5-e6', '♪capture'], // en passant
    ['e1', 'g1', 'e1-g1 h1-f1', '♪castle'],
  ]) {
    await play(page, from, to);
    expect(await trace(page)).toEqual([slides, sound]);
    await trace(page, 'g.reset()');
    await drag(page, from, to); // the piece is there already
    expect(await trace(page)).toEqual([sound]);
    await trace(page, 'g.reset()');
  }
  await clickSquare(page, 'e3'); // only the pawn can go there
  expect(await trace(page)).toEqual(['e2-e3', '♪move']);
});

test('promoting: picking a piece, and changing your mind', async ({ page }) => {
  await open(page, { pgn: free, config: { singleClickMove: true } });
  await play(page, 'c7', 'c8');
  expect(await takeTrace(page)).toEqual(['c7-c8']);
  await page.evaluate(() => (window as any).gameStore.cancelPromotion());
  expect(await trace(page)).toEqual(['c8-c7']);
  await play(page, 'h2', 'h4'); // the board still takes moves
  expect(await trace(page)).toEqual(['h2-h4', '♪move']);
  await trace(page, 'g.reset()');

  await clickSquare(page, 'c8'); // a single click: only the pawn can go there
  expect(await takeTrace(page)).toEqual(['c7-c8']);
  await page.locator('button[aria-label="Promote to Bishop"]').click();
  expect(await trace(page)).toEqual(['♪promote', 'xc8']);
  await trace(page, 'g.reset()');

  await drag(page, 'c7', 'c8');
  expect(await takeTrace(page)).toEqual([]);
  await page.locator('button[aria-label="Promote to Knight"]').click();
  expect(await trace(page)).toEqual(['♪promote', 'xc8']);
});

test('a puzzle: wrong move, answer, reply, restart', async ({ page }) => {
  const pgn = `${setUp('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')}1. e4 Kd7 2. Kf2 *`;
  await open(page, { pgn, boardMode: 'Puzzle', config: { handicap: 0 } });
  const answer = ['d1-e1', 'e2-e4', '♪move', 'e8-d7', '♪move'];
  await play(page, 'e1', 'd1');
  await page.waitForTimeout(600);
  expect(await trace(page)).toEqual(['e1-d1', '♪error', ...answer]);
  expect(await trace(page, 'g.reset()')).toEqual(['♪move']);
  await drag(page, 'e1', 'd1');
  await page.waitForTimeout(600);
  expect(await trace(page)).toEqual(['♪error', ...answer]);
});
