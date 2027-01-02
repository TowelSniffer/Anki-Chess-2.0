import { test, expect } from '@playwright/test';
import { bottomColor, evalBar, expectWhiteShare, openCard, play, turnEngineOn, winChance } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const start = { w: '4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1', b: '4k3/4p3/8/8/8/8/4P3/4K3 b - - 0 1' };
const card = (fen: string, moves = '*') => `[FEN "${fen}"]\n[SetUp "1"]\n\n${moves}`;
const pv = { w: 'e2e4 e7e5', b: 'e7e5 e2e4' };

// score: what the engine says, from the side to move. white: what that means for White.
const scores = [
  { score: 'cp 0', side: 0, text: '0.00' },
  { score: 'cp 35', side: 35, text: '0.35' },
  { score: 'cp -150', side: -150, text: '1.50' },
  { score: 'cp 1200', side: 1200, text: '12.0' },
  { score: 'mate 1', side: Infinity, text: '#1' },
  { score: 'mate 7', side: Infinity, text: '#7' },
  { score: 'mate -1', side: -Infinity, text: '#1' },
  { score: 'mate -4', side: -Infinity, text: '#4' },
  { score: 'cp 80 lowerbound', side: 80, text: '0.80' },
];

for (const turn of ['w', 'b'] as const)
  for (const { score, side, text } of scores)
    test(`engine says "${score}" with ${turn} to move`, async ({ page }) => {
      await openCard(page, { pgn: card(start[turn]), engine: [{ score, pv: pv[turn] }] });
      await turnEngineOn(page);
      const forWhite = turn === 'w' ? side : -side;
      const white = Math.abs(side) === Infinity ? (forWhite > 0 ? 100 : 0) : winChance(forWhite);
      await expectWhiteShare(page, white);

      const sign = !side ? '' : forWhite < 0 ? '-' : text.startsWith('#') ? '' : '+';
      const expected = text.startsWith('#') ? `#${sign}${text.slice(1)}` : `${sign}${text}`;
      await expect(page.locator('.player-bar .eval-text')).toHaveText(expected);
      const panel = page.locator('.engine-container .line .eval').first();
      await expect(panel).toHaveText(text.startsWith('#') ? `M${text.slice(1)}` : expected);
      if (side) {
        if (forWhite > 0) await expect(panel).toHaveClass(/white-adv/);
        else await expect(panel).not.toHaveClass(/white-adv/);
      }

      await page.keyboard.press('Control+f');
      await expect.poll(() => bottomColor(page)).toBe(turn === 'w' ? 'black' : 'white');
      await expectWhiteShare(page, white);
    });

for (const [text, white] of [
  ['0.0', 50], ['0.35', winChance(35)], ['-1.5', winChance(-150)], ['12.0', winChance(1200)],
  ['#3', 100], ['#+3', 100], ['#-3', 0],
] as [string, number][])
  test(`a saved [%eval ${text}] fills the bar as the engine would`, async ({ page }) => {
    await openCard(page, { pgn: card(start.w, `1. e4 {[%eval ${text}]} *`) });
    await page.keyboard.press('ArrowRight');
    await expectWhiteShare(page, white);
  });

const mates = [
  { name: 'White mates', fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', moves: '1. Rd8# *', white: 100 },
  { name: 'Black mates', fen: '3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', moves: '1... Rd1# *', white: 0 },
];
for (const engine of [false, true])
  for (const mate of mates)
    test(`${mate.name}, engine ${engine ? 'on' : 'off'}`, async ({ page }) => {
      const uci = mate.white ? 'd1d8' : 'd8d1';
      await openCard(page, { pgn: card(mate.fen, mate.moves), engine: [{ score: 'mate 1', pv: uci }] });
      if (engine) {
        await turnEngineOn(page);
        await expectWhiteShare(page, mate.white);
      }
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(300);
      await expectWhiteShare(page, mate.white);
      await page.keyboard.press('Control+f');
      await page.waitForTimeout(300);
      await expectWhiteShare(page, mate.white);
    });

for (const engine of [false, true])
  test(`stalemate is level, engine ${engine ? 'on' : 'off'}`, async ({ page }) => {
    await openCard(page, {
      pgn: card('7k/8/5K2/8/8/8/8/6Q1 w - - 0 1', '1. Qg6 *'),
      engine: [{ score: 'mate 1', pv: 'g1g7' }],
    });
    if (engine) {
      await turnEngineOn(page);
      await expectWhiteShare(page, 100);
    }
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    await expectWhiteShare(page, 50);
  });

test('lines are read in order, each with its own score', async ({ page }) => {
  await openCard(page, {
    pgn: card(start.b),
    config: { analysisLines: 3 },
    engine: [{ score: 'mate 2', pv: 'e7e5' }, { score: 'cp 40', pv: 'e7e6' }, { score: 'mate -5', pv: 'e8d8' }],
  });
  await turnEngineOn(page);
  const lines = page.locator('.engine-container .line .eval');
  await expect(lines).toHaveText(['M2', '-0.40', 'M5']);
  await expect(lines.nth(0)).not.toHaveClass(/white-adv/);
  await expect(lines.nth(2)).toHaveClass(/white-adv/);
  await expectWhiteShare(page, 0); // the best line only
});

for (const turn of ['w', 'b'] as const)
  for (const flipPgn of [false, true])
    test(`the bar while playing the engine: ${turn} to move, flipPgn ${flipPgn}`, async ({ page }) => {
      await openCard(page, {
        boardMode: 'Puzzle',
        pgn: start[turn],
        config: { flipPgn, aiEval: true, aiMoveTime: 0.1 },
        engine: [{ score: 'cp 200', pv: pv[turn] }],
      });
      // With Flip PGN the engine opens; otherwise you move and it answers
      if (!flipPgn) await play(page, pv[turn].slice(0, 2), pv[turn].slice(2, 4));
      if (!flipPgn) await page.evaluate((pv) => ((window as any).engineLines[0].pv = pv), turn === 'w' ? 'e7e5' : 'e2e4');
      await page.waitForTimeout(1200);
      const toMove = await page.evaluate(() => (window as any).gameStore.turn);
      await expectWhiteShare(page, winChance(toMove === 'w' ? 200 : -200));
      expect((await evalBar(page))!.bottom).toBe(await bottomColor(page));
    });

test('a saved 0.0 survives saving the note, and shows on the move', async ({ page }) => {
  await openCard(page, { pgn: card(start.w, '{[%eval 0.0]} 1. e4 {[%eval 0.0]} (1. e3 {[%eval 0.0]}) e5 *') });
  const pgn = await page.evaluate(() => (window as any).gameStore.exportCurrentPgn());
  expect(pgn.match(/\[%eval 0(\.0+)?\]/g)).toHaveLength(3);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.player-bar .eval-text')).toHaveText('0.00');
});

test('analysing a line grades a move that walks into mate', async ({ page }) => {
  await openCard(page, { pgn: card(start.w, '1. e4 e5 2. Kd2 Kd7 *') });
  await turnEngineOn(page);
  await page.waitForTimeout(200);
  // Level until 1. e4, after which Black has a forced mate
  await page.evaluate(() => {
    const w = window as any;
    const lines = [{ score: 'cp 0', pv: 'e2e4' }];
    Object.defineProperty(w, 'engineLines', {
      get: () => (w.gameStore.currentPathKey === '0' ? [{ score: 'mate 3', pv: 'e7e5' }] : lines),
    });
    return w.gameStore.batch.analyseLine();
  });
  const move = await page.evaluate(() => {
    const { nag, commentDiag } = (window as any).gameStore.rootGame.moves[0];
    return { nag: [...nag], eval: commentDiag.eval };
  });
  expect(move.eval).toBe('#-3');
  expect(move.nag).toContain('$4');
});

test('the bar catches up when moves change faster than the screen redraws', async ({ page }) => {
  const moves = '1. e4 {[%eval 3.0]} Kd7 2. Ke2 {[%eval -2.0]} Kd6 {[%eval 5.0]} *';
  await openCard(page, { pgn: card(start.w, moves) });
  await page.keyboard.press('ArrowRight');
  await expectWhiteShare(page, winChance(300));
  await page.evaluate(async () => {
    const { gameStore } = window as any;
    // The bar starts sliding, is told to jump, then to slide again, all within one frame
    for (const move of [1, 2, 3]) {
      gameStore.pgnPath = [move];
      for (let i = 0; i < 20; i++) await Promise.resolve();
    }
  });
  await expectWhiteShare(page, winChance(500));
});
