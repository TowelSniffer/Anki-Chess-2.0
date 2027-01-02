// Changing the moves of a game in the PGN editor: deleting, reordering lines, comments.
import { test, expect, type Page } from '@playwright/test';
import { pieces, play, store } from '../support/card';
import { openEditor, run } from '../support/editor';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const pgn = `[White "Ann"]
[Black "Bob"]

{start [%cal Ge2e4]} 1. e4 {king's pawn} e5 (1... c5 {Sicilian} 2. Nf3 (2. c3 d5 3. exd5) 2... d6 3. d4)
(1... e6 2. d4 d5) 2. Nf3 (2. Bc4 Nf6) 2... Nc6 *`;

/** Goes to a move, by the moves that lead to it */
const goTo = (page: Page, line: string) =>
  run(
    page,
    `
    const find = (moves) => { for (const m of moves) {
      if (m.historySan.replace(/\\d+\\.+ /g, '') === '${line}') return m;
      for (const v of m.variations) { const f = find(v); if (f) return f; } } };
    g.pgnPath = [...find(g.rootGame.moves).pgnPath]`,
  );
/** The moves leading to the open position */
const line = async (page: Page) =>
  ((await run(page, 'return g.currentMove?.historySan ?? ""')) as string).replace(/\d+\.+ /g, '');

async function menu(page: Page, san: string, item: string) {
  const move = page.locator('[data-path-key]').filter({ hasText: san }).first();
  await move.click({ button: 'right', trial: true }); // scrolled to
  await page.waitForTimeout(150); // scrolling closes the menu
  await move.click({ button: 'right' });
  await page.locator('.context-menu button').filter({ hasText: item }).click({ timeout: 3000 });
}

/** The moves as they would be saved, once everything about the tree has been checked */
async function saved(page: Page) {
  const problems = await run(
    page,
    `
    const wrong = [];
    const walk = (moves, line) => moves.forEach((m, i) => {
      const path = [...line, i];
      if (m.pgnPath.join() !== path.join()) wrong.push(m.san + ' thinks it is at ' + m.pgnPath);
      if (g.getMoveByPath(path) !== m) wrong.push(m.san + ' is not found at ' + path);
      m.variations.forEach((v, n) => walk(v, [...path, 'v', n]));
    });
    walk(g.rootGame.moves, []);
    return wrong;`,
  );
  expect(problems).toEqual([]);
  await page.waitForTimeout(300); // anything still moving on the board
  const { board, game } = await pieces(page);
  expect(board).toBe(game);
  const text = (await run(page, 'return g.exportCurrentPgn()')) as string;
  return text
    .replace(/^\[\w+ ".*"\]$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const start = '{start [%cal Ge2e4]}';

test('a game nobody changed', async ({ page }) => {
  await openEditor(page, pgn);
  expect(await saved(page)).toBe(
    `${start} 1. e4 {king's pawn} 1... e5 (1... c5 {Sicilian} 2. Nf3 (2. c3 d5 3. exd5) 2... d6 3. d4) (1... e6 2. d4 d5) 2. Nf3 (2. Bc4 Nf6) 2... Nc6 *`.replace(
      ' 1... e5',
      ' e5',
    ),
  );
});

// Every combination is in tests/logic/tree-edits.spec.ts; these are for the board and the menu
for (const [item, san, on] of [
  ['Make mainline', 'c5', 'e4 c5 Nf3 d6'],
  ['Make mainline', 'Bc4', 'e4 e5 Nf3'],
  ['Make mainline', 'c3', 'e4 c5 Nf3 d6'],
  ['Promote variation', 'e6', 'e4 c5 c3 d5'],
])
  test(`${item} ${san}: the board stays on ${on}`, async ({ page }) => {
    await openEditor(page, pgn);
    await goTo(page, on);
    await menu(page, san, item);
    await saved(page);
    expect(await line(page)).toBe(on);
  });

test('what making a line the main one saves', async ({ page }) => {
  await openEditor(page, pgn);
  await menu(page, 'c5', 'Make mainline');
  expect(await saved(page)).toBe(
    `${start} 1. e4 {king's pawn} c5 {Sicilian} (1... e5 2. Nf3 (2. Bc4 Nf6) 2... Nc6) (1... e6 2. d4 d5) 2. Nf3 (2. c3 d5 3. exd5) 2... d6 3. d4 *`,
  );
  await menu(page, 'e6', 'Promote variation');
  expect(await saved(page)).toContain('c5 {Sicilian} (1... e6 2. d4 d5) (1... e5 2. Nf3');
});

test('another first move: comments change places, what is drawn on the start stays', async ({
  page,
}) => {
  await openEditor(
    page,
    '{mine [%cal Ge2e4] [%eval 0.3]} 1. e4 e5 ({no} 1... c5) ({other} 1. d4 d5) 2. Nf3 *'
      .replace('({no} 1... c5) ({other} 1. d4 d5)', '')
      .replace('1. e4', '1. e4 ({other} 1. d4 d5)'),
  );
  await menu(page, 'd4', 'Make mainline');
  expect(await saved(page)).toBe(
    '{other [%cal Ge2e4] [%eval 0.3]} 1. d4 ({mine} 1. e4 e5 2. Nf3) 1... d5 *',
  );
  await menu(page, 'e4', 'Make mainline');
  expect(await saved(page)).toBe(
    '{mine [%cal Ge2e4] [%eval 0.3]} 1. e4 ({other} 1. d4 d5) 1... e5 2. Nf3 *',
  );
});

test('a comment on a line goes with the line', async ({ page }) => {
  await openEditor(page, '1. e4 {good} e5 ({Sicilian} 1... c5 {sharp} 2. Nf3) 2. Nf3 *');
  await menu(page, 'c5', 'Make mainline');
  expect(await saved(page)).toBe('1. e4 {good} c5 {Sicilian sharp} (1... e5 2. Nf3) 2. Nf3 *');
});

test('another first move without a comment', async ({ page }) => {
  await openEditor(page, '{mine [%cal Ge2e4]} 1. e4 (1. d4 d5) 1... e5 *');
  await menu(page, 'd4', 'Make mainline');
  expect(await saved(page)).toBe('{[%cal Ge2e4]} 1. d4 ({mine} 1. e4 e5) 1... d5 *');
});

for (const [on, san, then] of [
  ['e4 e5 Nf3 Nc6', 'Nc6', 'e4 e5 Nf3'], // the move itself
  ['e4 c5 Nf3 d6 d4', 'd6', 'e4 c5 Nf3'], // one after it
  ['e4 c5 c3 d5', 'c5', 'e4'], // a line off it
  ['e4 e6 d4', 'c5', 'e4 e6 d4'], // a line next to it
  ['e4 c5 Nf3', 'e6', 'e4 c5 Nf3'],
  ['e4 e6 d4', 'e5', 'e4'], // the move it is an alternative to
  ['e4 e5 Nf3', 'e4', ''],
])
  test(`deleting from ${san}, on ${on}`, async ({ page }) => {
    await openEditor(page, pgn);
    await goTo(page, on);
    await menu(page, san, 'Delete from here');
    await saved(page);
    expect(await line(page)).toBe(then);
  });

test('moves can be added after every change', async ({ page }) => {
  await openEditor(page, pgn);
  await goTo(page, 'e4 c5 Nf3 d6 d4');
  await menu(page, 'c5', 'Make mainline');
  await play(page, 'c5', 'd4');
  await expect.poll(() => line(page)).toBe('e4 c5 Nf3 d6 d4 cxd4');
  await menu(page, 'd6', 'Delete from here');
  await page.locator('#board').evaluate((el) => el.scrollIntoView()); // the menu scrolled the page
  await play(page, 'b8', 'c6');
  await expect.poll(() => line(page)).toBe('e4 c5 Nf3 Nc6');
  await goTo(page, 'e4 c5');
  await play(page, 'd2', 'd4');
  await expect.poll(() => line(page)).toBe('e4 c5 d4');
  expect(await saved(page)).toContain('2. Nf3 (2. c3 d5 3. exd5) (2. d4) 2... Nc6 *');
});

test('comments and arrows', async ({ page }) => {
  await openEditor(page, '1. e4 (1. d4 d5) 1... e5 *');
  const type = async (text: string) => {
    await page.keyboard.press('Control+Backspace');
    if (text) await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await menu(page, 'e4', 'Add game comment');
  await type('game');
  await menu(page, 'd4', 'Add line comment');
  await type('line');
  await menu(page, 'd5', 'Add move comment');
  await type('move');
  await run(page, "g.embedDrawnShapes({ colorArrows: ['Ge2e4'], colorFields: [] })");
  await goTo(page, 'd4');
  await run(page, "g.embedDrawnShapes({ colorArrows: [], colorFields: ['Rd4'] })");
  expect(await saved(page)).toBe(
    '{game [%cal Ge2e4]} 1. e4 ({line} 1. d4 {[%csl Rd4]} d5 {move}) 1... e5 *',
  );
  await menu(page, 'e4', 'Edit game comment');
  await type('');
  await menu(page, 'd4', 'Edit line comment');
  await type('');
  await menu(page, 'd5', 'Edit move comment');
  await type('');
  expect(await saved(page)).toBe('{[%cal Ge2e4]} 1. e4 (1. d4 {[%csl Rd4]} d5) 1... e5 *');
});

test('a chapter that cannot be read does not show the players of the last one', async ({
  page,
}) => {
  const bad = '[White "Cat"]\n[Black "Dan"]\n\n1. e4 Ke4 *';
  await openEditor(page, `${pgn}\n\n${bad}`);
  await run(page, 'g.chapters.open(1)');
  expect(await run(page, 'return [g.rootGame.tags.White, g.rootGame.moves.length]')).toEqual([
    'Cat',
    0,
  ]);
});
