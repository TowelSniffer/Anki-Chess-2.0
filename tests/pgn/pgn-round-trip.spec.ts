import { test, expect, type Page } from '@playwright/test';
import { escapeTag, getPgnTagValue, parsePGN, setPgnTag } from '$features/pgn/pgnParsing';
import { openCard, store, turnEngineOn } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const exported = (page: Page) =>
  page.evaluate(() => (window as any).gameStore.exportCurrentPgn() as string);

test('tag values keep their quotes and backslashes', () => {
  for (const name of ['The "Fried Liver"', 'C:\\games\\', 'costs $1 and $&', 'ends in "', 'a ] b']) {
    const added = setPgnTag('[Site "x"]\n\n1. e4 *', 'ChapterName', name);
    expect(getPgnTagValue(added, 'ChapterName')).toBe(name);
    expect((parsePGN(added).parsedPgn.tags as any).ChapterName).toBe(name);
    // Renaming replaces the whole old value, and nothing else
    expect(setPgnTag(added, 'ChapterName', 'New')).toBe('[ChapterName "New"]\n[Site "x"]\n\n1. e4 *');
  }
  expect(getPgnTagValue(`[Event "${escapeTag('true')}"]`, 'Event')).toBe(true);
});

test('a comment before a move symbol is read', () => {
  const { parsedPgn, error } = parsePGN('1. e4 {hi} $1 e5 *');
  expect(error).toBeUndefined();
  expect(parsedPgn.moves[0]).toMatchObject({ nag: ['$1'], commentAfter: 'hi' });
});

test('saving keeps quotes in tags, and commands the template does not know', async ({ page }) => {
  const pgn =
    '[Event "The \\"Fried Liver\\""]\n\n{[%foo bar] intro} 1. e4 {[%tqu "En","find it",10] [%eval 0.3] hi} (1. d4 {[%mdl 128]}) *';
  await openCard(page, { pgn });
  const saved = await exported(page);
  expect(saved).toContain('[Event "The \\"Fried Liver\\""]');
  expect(saved).toContain('{intro [%foo bar]}');
  expect(saved).toContain('1. e4 {hi [%eval 0.3] [%tqu "En","find it",10]}');
  expect(saved).toContain('{[%mdl 128]}');

  // And it opens again, to be saved the same way
  await openCard(page, { pgn: saved });
  expect(await exported(page)).toBe(saved);
});

test('a null move loads, shows on the board and is saved', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openCard(page, { pgn: '1. e4 -- 2. d4 (2. Nf3 Z0) d5 *', engine: [{ score: 'cp 30', pv: 'd2d4' }] });
  await page.keyboard.press('ArrowRight');
  // The next move is the null move: no arrow for it
  expect(await page.evaluate(() => (window as any).gameStore.systemShapes.length)).toBe(0);

  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#board square.last-move:visible')).toHaveCount(0);
  expect(await store(page, 'fen')).toContain('/4P3/8/PPPP1PPP/RNBQKBNR w');
  expect(await page.evaluate(() => (window as any).gameStore.cg.state.turnColor)).toBe('white');
  await expect(page.locator('#board piece.black')).toHaveCount(16);

  expect(await exported(page)).toContain('1. e4 -- 2. d4 (2. Nf3 --) 2... d5');

  // Engines refuse null moves, so they are given the position itself
  await turnEngineOn(page);
  const position = () =>
    page.evaluate(() => (window as any).engineLog.filter((c: string) => c.startsWith('position')).at(-1));
  await expect.poll(position).toBe(`position fen ${await store(page, 'fen')}`);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => store(page, 'currentPathKey')).toBe('2');
  await expect.poll(position).toBe(`position fen ${await store(page, 'fen')}`);
  await expect(page.locator('#board square.last-move:visible')).toHaveCount(2);

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(position).toMatch(/^position startpos moves e2e4$/);
  expect(errors).toEqual([]);
});
