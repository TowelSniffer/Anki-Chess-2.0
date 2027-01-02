import { test, expect, type Page } from '@playwright/test';
import { clickSquare, openCard, play, showBack, showCard, store, turnEngineOn } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const fen = '4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1';
const line = `[White "White"]\n[Black "Black"]\n[FEN "${fen}"]\n[SetUp "1"]\n\n`;
const puzzle = `${line}1. e4 {First note} (1. e3 Kd7 2. Ke2) 1... e5 2. Ke2 Ke7 3. Kd3 *`;
const short = `${line}1. e4 *`;
const path = (page: Page) => store(page, 'currentPathKey');
const engineLog = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).engineLog);
const line1 = [{ score: 'cp 30', pv: 'e2e4' }];

for (const on of [true, false]) {
  test(`showCoordinates ${on}`, async ({ page }) => {
    await openCard(page, { pgn: puzzle, config: { showCoordinates: on } });
    await expect(page.locator('#board coords')).toHaveCount(on ? 2 : 0);
    // Changed in the settings, without reloading the card
    await page.evaluate((on) => {
      const w = window as any;
      w.USER_CONFIG = { ...w.USER_CONFIG, showCoordinates: !on };
      w.CARD_CONFIG = { modelName: 'Chess', cardName: 'Card 2' };
      w.__ANKI_CHESS_APP__.refreshUserConfig();
    }, on);
    await expect(page.locator('#board coords')).toHaveCount(on ? 0 : 2);
  });

  test(`singleClickMove ${on}`, async ({ page }) => {
    await openCard(page, { pgn: `${line}*`, config: { singleClickMove: on } });
    await clickSquare(page, 'e4'); // only the pawn can go there
    await page.waitForTimeout(300);
    expect(await path(page)).toBe(on ? '0' : '');
  });

  test(`acceptVariations ${on}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: puzzle, config: { acceptVariations: on } });
    await play(page, 'e2', 'e3');
    await expect.poll(() => store(page, 'mistakesOnMove')).toBe(on ? 0 : 1);
    if (on) await expect.poll(() => path(page)).toBe('0,v,0,1');
    else await expect.poll(() => path(page)).toBe('');
  });

  test(`disableAltLineArrows ${on}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: puzzle, randomTurns: true, config: { disableAltLineArrows: on } });
    await play(page, 'e2', 'e4');
    await expect.poll(() => path(page)).toBe('1');
    await page.waitForTimeout(300);
    const arrows = await page.locator('#board svg.cg-shapes line, #board svg.cg-shapes g g').count();
    if (on) expect(arrows).toBe(0);
    else expect(arrows).toBeGreaterThan(0);
  });

  test(`muteAudio ${on}`, async ({ page }) => {
    await page.addInitScript(() => {
      (window as any).sounds = 0;
      HTMLMediaElement.prototype.play = async () => void (window as any).sounds++;
    });
    await openCard(page, { pgn: puzzle, config: { muteAudio: on } });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    const sounds = await page.evaluate(() => (window as any).sounds);
    if (on) expect(sounds).toBe(0);
    else expect(sounds).toBeGreaterThan(0);
  });

  test(`frontText ${on}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: puzzle, config: { frontText: on } });
    await showCard(page, { pgn: puzzle, userText: 'Find the plan' });
    await page.waitForTimeout(200);
    await expect(page.locator('#textField')).toHaveCount(on ? 1 : 0);
    await showBack(page);
    await expect(page.locator('#textField')).toHaveText('Find the plan');
  });

  test(`showPuzzleComments ${on}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: puzzle, randomTurns: true, config: { showPuzzleComments: on } });
    await play(page, 'e2', 'e4');
    await expect.poll(() => path(page)).toBe('1');
    await expect(page.locator('#pgnViewer').getByText('First note')).toHaveCount(on ? 1 : 0);
    await showBack(page);
    await expect(page.locator('#pgnViewer').getByText('First note')).toHaveCount(1);
  });

  test(`lightMode ${on}`, async ({ page }) => {
    await openCard(page, { pgn: puzzle, config: { lightMode: on } });
    expect(await page.evaluate(() => document.body.classList.contains('light-theme'))).toBe(on);
  });

  test(`shortcuts ${on}`, async ({ page }) => {
    await openCard(page, { pgn: puzzle, config: { shortcuts: on } });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    expect(await path(page)).toBe(on ? '0' : '');
  });
}

test('animationTime reaches the board', async ({ page }) => {
  await openCard(page, { pgn: puzzle, config: { animationTime: 350 } });
  expect(await page.evaluate(() => (window as any).gameStore.cg.state.animation.duration)).toBe(350);
});

test('maxBoardSize limits the board', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openCard(page, { pgn: puzzle, config: { maxBoardSize: 400 } });
  const { width } = (await page.locator('#board').boundingBox())!;
  expect(width).toBeLessThanOrEqual(400);
  expect(width).toBeGreaterThan(350);
});

test('the title names the players in their own colours, whichever side you play', async ({ page }) => {
  const pgn = puzzle.replace('[White "White"]', '[White "Carlsen"]').replace('[Black "Black"]', '[Black "Tal"]');
  await openCard(page, { boardMode: 'Puzzle', pgn, config: { flipPgn: true } }); // you play Black
  const names = page.locator('.pgn-tags .tag-players > span[style]');
  await expect(names).toHaveText(['Carlsen', 'Tal']);
  await expect(names.nth(0)).toHaveAttribute('style', /--white-adv/);
  await expect(names.nth(1)).toHaveAttribute('style', /--black-adv/);
});

for (const handicap of [0, 2])
  test(`handicap ${handicap}: that many mistakes are forgiven`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: puzzle, config: { handicap } });
    for (let mistake = 1; mistake <= handicap + 1; mistake++) {
      expect(await store(page, 'puzzleScore')).toBeNull();
      await play(page, 'e1', ['d1', 'f1', 'd2'][mistake - 1]);
      await expect.poll(() => store(page, 'mistakesOnMove')).toBe(mistake);
      if (mistake <= handicap) await expect.poll(() => page.evaluate(() => !(window as any).gameStore.playback.isPlaying)).toBe(true);
    }
    await expect.poll(() => store(page, 'puzzleScore')).toBe('fail');
    await expect.poll(async () => (await path(page)).length).toBeGreaterThan(0); // the answer is shown
  });

for (const autoAdvance of [true, false])
  test(`autoAdvance ${autoAdvance} when solved`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: short, config: { autoAdvance } });
    await play(page, 'e2', 'e4');
    await page.waitForTimeout(900);
    expect(await store(page, 'boardMode')).toBe(autoAdvance ? 'Viewer' : 'Puzzle');
  });

for (const [autoAdvance, timerAdvance] of [[true, true], [true, false], [false, true]])
  test(`time runs out: autoAdvance ${autoAdvance}, timerAdvance ${timerAdvance}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: short, config: { timer: 500, autoAdvance, timerAdvance } });
    await page.waitForTimeout(1500);
    expect(await store(page, 'boardMode')).toBe(autoAdvance && timerAdvance ? 'Viewer' : 'Puzzle');
  });

test('timer and increment', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: puzzle, randomTurns: true, config: { timer: 20000, increment: 5000 } });
  const left = () => page.evaluate(() => (window as any).gameStore.timerStore.remainingTime);
  expect(await left()).toBeLessThanOrEqual(20000);
  await expect.poll(left).toBeLessThan(19900);
  await play(page, 'e2', 'e4');
  await expect.poll(left).toBeGreaterThan(22000);
  expect(await left()).toBeLessThan(25000);
});

for (const strictScoring of [true, false])
  test(`running out of time scores, strictScoring ${strictScoring}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: short, config: { timer: 300, strictScoring } });
    await page.waitForTimeout(700);
    await play(page, 'e2', 'e4');
    await expect.poll(() => store(page, 'puzzleScore')).toBe(strictScoring ? 'fail' : 'pass');
  });

test('analysisTime and analysisLines', async ({ page }) => {
  await openCard(page, { pgn: puzzle, engine: line1, config: { analysisTime: 1, analysisLines: 3 } });
  await turnEngineOn(page);
  await expect.poll(() => engineLog(page)).toContain('go infinite');
  expect(await engineLog(page)).toContain('setoption name MultiPV value 3');
  // Since the search began: starting the engine sends a stop of its own
  const sinceGo = async () => {
    const log: string[] = await engineLog(page);
    return log.slice(log.indexOf('go infinite'));
  };
  expect(await sinceGo()).not.toContain('stop');
  await page.waitForTimeout(1200);
  expect(await sinceGo()).toContain('stop');
});

for (const [aiElo, sent] of [[1800, 1800], [500, 1320], [4000, 3190]])
  test(`aiMoveTime, and aiElo ${aiElo}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: fen, engine: [{ score: 'cp 0', pv: 'e7e5' }], config: { aiElo, aiMoveTime: 0.7 } });
    await play(page, 'e2', 'e4');
    await expect.poll(() => engineLog(page)).toContain('go movetime 700');
    expect(await engineLog(page)).toContain(`setoption name UCI_Elo value ${sent}`);
    await expect.poll(() => path(page)).toBe('1');
  });

test('batchMoveTime', async ({ page }) => {
  await openCard(page, { pgn: puzzle, engine: line1, config: { batchMoveTime: 0.6 } });
  await turnEngineOn(page);
  await page.waitForTimeout(200);
  await page.evaluate(() => (window as any).gameStore.batch.analyseLine());
  expect(await engineLog(page)).toContain('go movetime 600');
});

test('an addon engine that is not there falls back to the built-in one', async ({ page }) => {
  await openCard(page, { pgn: puzzle, engine: line1, config: { addonEngineIndex: 3, batchEngineIndex: 5 } });
  await turnEngineOn(page);
  await expect(page.locator('.player-bar .eval-text')).toHaveText('+0.30');
});

for (const [name, width, height, maxBoardSize, size] of [
  ['phone', 390, 844, 1000, [9, 9]],
  ['desktop', 1920, 1200, 1000, [16, 18]],
  ['desktop with a small board', 1920, 1200, 400, [9, 9]],
] as [string, number, number, number, [number, number]][])
  test(`coordinates grow with the board: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openCard(page, { pgn: puzzle, config: { maxBoardSize } });
    const px = await page
      .locator('#board coords')
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(px).toBeGreaterThanOrEqual(size[0]);
    expect(px).toBeLessThanOrEqual(size[1]);
  });

// Both knights can go to e4. $4 is a blunder, $6 an inaccuracy, $3 brilliant.
for (const [name, moves, played] of [
  ['the main line over a blunder', '1. Nfe4 (1. Nde4 $4) *', 'f2'],
  ['the main line over a brilliant variation', '1. Nfe4 (1. Nde4 $3) *', 'f2'],
  ['the main line, even when it is the blunder', '1. Nfe4 $4 (1. Nde4) *', 'f2'],
  ['a variation over a blunder, when the main line goes elsewhere', '1. Ke2 (1. Nfe4 $4) (1. Nde4) *', 'd2'],
  ['an inaccuracy over a blunder', '1. Ke2 (1. Nfe4 $4) (1. Nde4 $6) *', 'd2'],
])
  test(`one click plays ${name}`, async ({ page }) => {
    await openCard(page, { pgn: `[FEN "4k3/8/8/8/8/8/3N1N2/4K3 w - - 0 1"]\n[SetUp "1"]\n\n${moves}` });
    await clickSquare(page, 'e4');
    await expect.poll(() => page.evaluate(() => (window as any).gameStore.currentMove?.from)).toBe(played);
  });
