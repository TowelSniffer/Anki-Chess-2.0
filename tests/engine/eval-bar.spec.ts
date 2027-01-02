// Where the evaluation bar goes while there is nothing new to show. What it shows for a score is
// in engine-scores.spec.ts.
import { test, expect, type Page } from '@playwright/test';
import { bottomColor, evalBar, expectWhiteShare, openCard, settledBar, showBack, turnEngineOn, winChance } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const card = (moves: string) => `[FEN "4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1"]\n[SetUp "1"]\n\n${moves}`;
const engine = [{ score: 'cp 300', pv: 'e2e4 e7e5' }];

/** From here on the engine has nothing to say */
const silence = (page: Page) => page.evaluate(() => ((window as any).engineLines = []));

const flip = async (page: Page) => {
  const before = await bottomColor(page);
  await page.keyboard.press('Control+f');
  await expect.poll(() => bottomColor(page)).not.toBe(before);
};

test('the bar stays where it is until the engine scores the new position', async ({ page }) => {
  await openCard(page, { pgn: card('1. e4 e5 *'), engine });
  await turnEngineOn(page);
  await expectWhiteShare(page, winChance(300));
  await silence(page);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  expect((await settledBar(page)).white).toBeCloseTo(winChance(300), 0);
});

test('meanwhile turning the board round turns the bar with it', async ({ page }) => {
  await openCard(page, { pgn: card('1. e4 e5 *'), engine });
  await turnEngineOn(page);
  await expectWhiteShare(page, winChance(300));
  await silence(page);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  await flip(page);
  await page.waitForTimeout(200);
  const bar = await settledBar(page);
  expect(bar.white).toBeCloseTo(winChance(300), 0);
  expect(bar.bottom).toBe('black');
});

test('the score saved on the move is shown while the engine is silent', async ({ page }) => {
  await openCard(page, { pgn: card('1. e4 {[%eval -2.0]} e5 *'), engine });
  await turnEngineOn(page);
  await expectWhiteShare(page, winChance(300));
  await silence(page);
  await page.keyboard.press('ArrowRight');
  await expectWhiteShare(page, winChance(-200));
});

test('the bar appears at the score, without sliding there', async ({ page }) => {
  await openCard(page, { pgn: card('1. e4 {[%eval 5.0]} e5 2. Ke2 {[%eval -5.0]} Ke7 *') });
  expect(await evalBar(page)).toBeNull();
  for (const white of [winChance(500), winChance(-500)]) {
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
    expect((await evalBar(page))!.white).toBeCloseTo(white, 0);
    await page.keyboard.press('ArrowRight'); // no score here: no bar
    await expect.poll(() => evalBar(page)).toBeNull();
  }
});

test('between two scored moves it slides', async ({ page }) => {
  await openCard(page, { pgn: card('1. e4 {[%eval 5.0]} e5 {[%eval -5.0]} *') });
  await page.keyboard.press('ArrowRight');
  await expectWhiteShare(page, winChance(500));
  const places = await page.evaluate(async () => {
    const places = [];
    (window as any).gameStore.next();
    for (let i = 0; i < 90; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      const fill = document.querySelector<HTMLElement>('.eval-fill')!;
      places.push(parseFloat(fill.style.transform.match(/,\s*(-?[\d.e-]+)%/)![1]));
    }
    return places;
  });
  expect(new Set(places.map(Math.round)).size).toBeGreaterThan(5);
  await expectWhiteShare(page, winChance(-500));
});

test('on a timed puzzle the bar is the clock, and the back shows the score at once', async ({ page }) => {
  await openCard(page, {
    boardMode: 'Puzzle',
    pgn: card('{[%eval 5.0]} 1. e4 e5 *'),
    config: { timer: 4000, storePgnPath: false },
  });
  const fill = () =>
    page.evaluate(() => {
      const fill = document.querySelector<HTMLElement>('.timerMode .eval-fill');
      return fill && 100 + parseFloat(fill.style.transform.match(/,\s*(-?[\d.e-]+)%/)![1]);
    });
  await expect.poll(fill).toBeGreaterThan(5);
  const early = (await fill())!;
  await page.waitForTimeout(500);
  const late = (await fill())!;
  expect(late - early).toBeGreaterThan(8);
  expect(late - early).toBeLessThan(40);

  await showBack(page);
  await expect(page.locator('.timerMode')).toHaveCount(0);
  await expectWhiteShare(page, winChance(500));
});
