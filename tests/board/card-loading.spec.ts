// What is kept and what starts afresh when the card on the page changes.
import { test, expect, type Page } from '@playwright/test';
import { openCard, pieces, play, showBack, showCard, store } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const setUp = (fen: string) => `[FEN "${fen}"]\n[SetUp "1"]\n\n`;
const pgn = `${setUp('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')}1. e4 Kd7 2. Kf2 *`;
const other = `${setUp('6k1/8/8/8/8/8/P7/K7 w - - 0 1')}1. a4 Kf7 *`;
const chapters = `[Event "one"]\n${pgn}\n\n[Event "two"]\n${other}`;
const engineCard = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';

const call = (page: Page, name: string, value: unknown) =>
  page.evaluate(([name, value]) => (window as any).__ANKI_CHESS_APP__[name as string](value), [name, value] as const);
const path = (page: Page) => store(page, 'currentPathKey');
const clockRuns = (page: Page) => page.evaluate(() => (window as any).gameStore.timerStore.isRunning);
/** The moves tried on the card so far, right or wrong */
const tried = (page: Page) =>
  page.evaluate(() => {
    const marked: string[] = [];
    const walk = (moves: any[]) =>
      moves.forEach((m) => {
        if (m.nag?.some((n: string) => /^\$100[01]$/.test(n))) marked.push(m.san);
        m.variations?.forEach(walk);
      });
    walk((window as any).gameStore.rootGame.moves);
    return marked.sort();
  });
const chapter = (page: Page) => page.evaluate(() => (window as any).gameStore.chapters.activeIndex);
const settled = async (page: Page) => {
  await page.waitForTimeout(500);
  const { board, game } = await pieces(page);
  expect(board).toBe(game);
};

/** One wrong move, then the right one and the reply */
async function playSome(page: Page) {
  await play(page, 'e1', 'd1');
  await settled(page);
  await play(page, 'e2', 'e4');
  await expect.poll(() => path(page)).toBe('1');
  await settled(page);
}

async function expectFresh(page: Page) {
  await settled(page);
  expect(await path(page)).toBe('');
  expect(await tried(page)).toEqual([]);
  expect(await store(page, 'puzzleScore')).toBeNull();
  expect(await store(page, 'mistakes')).toBe(0);
  expect(await store(page, 'finishedClock')).toBeNull();
}

// --- In review ---

for (const [name, next] of [['another note', other], ['a card with the same PGN', pgn]])
  for (const side of ['front', 'back'])
    test(`${name} after the ${side}: starts afresh`, async ({ page }) => {
      await openCard(page, { boardMode: 'Puzzle', pgn, config: { timer: 20000 } });
      await playSome(page);
      await page.locator('button[title="View Solution"]').click();
      await settled(page);
      if (side === 'back') await showCard(page, { pgn, back: true });
      await showCard(page, { pgn: next });
      await expectFresh(page);
      expect(await store(page, 'boardMode')).toBe('Puzzle');
      expect(await clockRuns(page)).toBe(true);
      await play(page, next === pgn ? 'e2' : 'a2', next === pgn ? 'e4' : 'a4');
      await expect.poll(() => path(page)).toBe('1');
    });

test('the back shows how the front was left, also when it is shown again', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn, config: { timer: 20000 } });
  await playSome(page);
  await play(page, 'e1', 'f2');
  await expect.poll(() => store(page, 'puzzleScore')).toBe('pass');
  await showCard(page, { pgn, back: true });
  await settled(page);
  expect(await store(page, 'boardMode')).toBe('Viewer');
  expect(await path(page)).toBe('2');
  expect(await tried(page)).toEqual(['Kd1', 'Kf2', 'e4']);
  expect(await store(page, 'puzzleScore')).toBe('pass');
  expect(await store(page, 'finishedClock')).toBeGreaterThan(0);

  await page.evaluate(() => (window as any).gameStore.prev());
  await showCard(page, { pgn, back: true });
  await settled(page);
  expect(await path(page)).toBe('1');
});

test('the back of another card without its front, as when previewing', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn });
  await page.locator('button[title="View Solution"]').click();
  await settled(page);
  await showCard(page, { pgn, back: true });
  await showCard(page, { pgn: other, back: true });
  await expectFresh(page);
  await page.evaluate(() => (window as any).gameStore.next());
  await settled(page);
  expect(await path(page)).toBe('0');
});

test('cards of one note, each with a chapter', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: chapters });
  await playSome(page);
  await showCard(page, { pgn: chapters, back: true });
  await showCard(page, { pgn: chapters, chapterIdx: 1 });
  await expectFresh(page);
  expect(await chapter(page)).toBe(1);
  await showCard(page, { pgn: chapters, chapterIdx: 1, back: true });
  await settled(page);
  expect(await chapter(page)).toBe(1);
  await showCard(page, { pgn: chapters, chapterIdx: 0 });
  await expectFresh(page);
  expect(await chapter(page)).toBe(0);
});

test('a chapter put right after the card was shown', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: chapters, config: { timer: 20000 } });
  await call(page, 'setChapter', 1);
  await expectFresh(page);
  expect(await chapter(page)).toBe(1);
  expect(await clockRuns(page)).toBe(true);
  await showCard(page, { pgn: chapters, chapterIdx: 1, back: true });
  await settled(page);
  expect(await chapter(page)).toBe(1);

  // On the back it is like opening another chapter: what was done to this one is kept
  await page.evaluate(() => (window as any).gameStore.next());
  await call(page, 'setChapter', 0);
  await settled(page);
  expect(await chapter(page)).toBe(0);
  await page.evaluate(() => (window as any).gameStore.chapters.open(1));
  await settled(page);
  expect(await path(page)).toBe('0');
});

test('a game against the engine, between two puzzles', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn, engine: [{ score: 'cp 10', pv: 'e8d7' }] });
  await showCard(page, { pgn: engineCard });
  await expect.poll(() => store(page, 'boardMode')).toBe('AI');
  await settled(page);
  await play(page, 'e2', 'e4');
  await expect.poll(() => path(page)).toBe('1');
  await showCard(page, { pgn: engineCard, back: true });
  await settled(page);
  expect(await store(page, 'boardMode')).toBe('Viewer');
  expect(await path(page)).toBe('1');
  await showCard(page, { pgn });
  await expectFresh(page);
  expect(await store(page, 'boardMode')).toBe('Puzzle');
});

for (const storePgnPath of [true, false])
  test(`the page is reloaded for the back (old AnkiDroid), storePgnPath ${storePgnPath}`, async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn, config: { timer: 20000, storePgnPath } });
    await playSome(page);
    await play(page, 'e1', 'f2');
    await expect.poll(() => store(page, 'puzzleScore')).toBe('pass');
    await page.addInitScript(() => ((window as any).DEV_OVERRIDES.boardMode = 'Viewer'));
    await page.reload();
    await page.waitForFunction(() => !!(window as any).gameStore?.cg);
    await settled(page);
    expect(await path(page)).toBe(storePgnPath ? '2' : '');
    expect(await tried(page)).toEqual(['Kd1', 'Kf2', 'e4']);
    expect(await store(page, 'puzzleScore')).toBe('pass');
    expect(await store(page, 'finishedClock')).toBeGreaterThan(0);
  });

// --- By the user ---

test('turning on "play both sides" starts the puzzle again', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn, config: { timer: 20000 } });
  await playSome(page);
  await page.evaluate(() => {
    const w = window as any;
    w.USER_CONFIG = { ...w.USER_CONFIG, playBothSides: true };
    w.CARD_CONFIG = { modelName: 'Chess', cardName: 'Card 2' };
    w.__ANKI_CHESS_APP__.refreshUserConfig();
  });
  await expect.poll(() => store(page, 'boardMode')).toBe('Study');
  await expectFresh(page);
  expect(await clockRuns(page)).toBe(true);
});

test('loading a PGN replaces everything, also with the PGN it was loaded with', async ({ page }) => {
  await openCard(page, { pgn: chapters });
  await call(page, 'setChapter', 1);
  for (const pgn of [chapters, chapters]) {
    await page.evaluate(() => (window as any).gameStore.next());
    await call(page, 'loadPgn', pgn);
    await expectFresh(page);
    expect(await chapter(page)).toBe(0);
  }
});
