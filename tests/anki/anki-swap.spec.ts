import { expect } from '@playwright/test';
import { clickSquare, drawnEngineArrows, occupied, openReviewer, test } from '../support/anki';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const WHITE = '1. e4 e5 2. Nf3 Nc6 *';
const BLACK = '[SetUp "1"]\n[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]\n\n1... e5 2. Nf3 *';

const engineOn = async (page: import('@playwright/test').Page) => {
  await page.locator('button[title^="Turn Engine On"]').click();
  await expect.poll(() => drawnEngineArrows(page)).toBeGreaterThan(0);
};
const facing = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (document.querySelector('#board.orientation-black, #board .orientation-black') ? 'black' : 'white'));

for (const [name, first, second] of [
  ['the same way round', WHITE, WHITE],
  ['the other way round', WHITE, BLACK],
  ['the other way round again', BLACK, WHITE],
])
  test(`engine arrows do not follow to a card ${name}`, async ({ page, bundle }) => {
    const anki = await openReviewer(page, bundle);
    await anki.question(first);
    await anki.answer(first);
    await expect.poll(() => facing(page)).toBe(first === WHITE ? 'white' : 'black');
    await engineOn(page);

    await anki.question(second);
    await expect.poll(() => facing(page)).toBe(second === WHITE ? 'white' : 'black');
    await page.waitForTimeout(300);
    expect(await drawnEngineArrows(page)).toBe(0);

    // Undo the review, analyse the first card again, and go on
    await anki.question(first);
    await anki.answer(first);
    await engineOn(page);
    await anki.question(second);
    await page.waitForTimeout(300);
    expect(await drawnEngineArrows(page)).toBe(0);

    await anki.answer(second);
    await page.waitForTimeout(300);
    expect(await drawnEngineArrows(page)).toBe(0);
  });

test('another note type closes the app, though a later run of the script does it', async ({ page, bundle }) => {
  const anki = await openReviewer(page, bundle);
  await anki.question(WHITE);
  await anki.answer(WHITE);
  await engineOn(page);
  await page.evaluate(() => ((window as any).engineLog.length = 0));
  await anki.otherNote();
  await expect(page.locator('#chessRs-persistent-root')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).engineLog)).toContain('stop');
  // Removed when the app is unmounted
  expect(await page.evaluate(() => typeof (window as any).__ANKI_CHESS_APP__)).toBe('undefined');

  await anki.question(WHITE);
  await expect(page.locator('#board piece').first()).toBeVisible();
});

test('after a reload, a native engine still busy with the last card starts afresh', async ({ page, bundle }) => {
  const anki = await openReviewer(page, bundle, { native: true, config: { addonEngineIndex: 0 } });
  await anki.question(WHITE);
  await anki.answer(WHITE);
  await page.waitForTimeout(100); // the add-on's handshake
  await engineOn(page);

  await page.reload();
  await anki.question(BLACK);
  await anki.answer(BLACK);
  await page.waitForTimeout(100);
  await engineOn(page);
  await expect(page.locator('.engine-container .line .moves').first()).toHaveText(/Na6/);
});

test('the board in the help window leaves the card and its engine alone', async ({ page, bundle }) => {
  const anki = await openReviewer(page, bundle);
  await anki.question(WHITE);
  await anki.answer(WHITE);
  await engineOn(page);

  await page.keyboard.press('Control+h');
  await page.locator('.tab-btn', { hasText: 'Interactive Examples' }).click();
  await expect(page.locator('.demo-wrapper piece').first()).toBeVisible();
  await page.locator('.close-btn').click();
  await expect(page.locator('.demo-wrapper')).toHaveCount(0);

  // The engine goes on to the next position
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.engine-container .line .moves').first()).toHaveText(/Na6/);

  // And still stops with the card
  await page.evaluate(() => ((window as any).engineLog.length = 0));
  await anki.otherNote();
  await expect(page.locator('#chessRs-persistent-root')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).engineLog)).toContain('stop');
});

test('cards of one note: each side and each chapter shows the right game', async ({ page, bundle }) => {
  const game = (name: string, fen: string, moves: string) =>
    `[Event "${name}"]\n[FEN "${fen}"]\n[SetUp "1"]\n\n${moves} *`;
  const note = [
    '[ClozeMap "1:0,2:1"]',
    game('one', '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', '1. e4 Kd7 2. Kf2'),
    '',
    game('two', '6k1/8/8/8/8/8/P7/K7 w - - 0 1', '1. a4 Kf7'),
  ].join('\n');
  const anki = await openReviewer(page, bundle);

  await anki.question(note, 1);
  await expect.poll(() => occupied(page)).toBe('e1 e2 e8');
  await clickSquare(page, 'e4');
  await expect.poll(() => occupied(page)).toBe('d7 e1 e4');
  await anki.answer(note, 1);
  await page.waitForTimeout(300);
  expect(await occupied(page)).toBe('d7 e1 e4'); // as it was left

  await anki.question(note, 2);
  await expect.poll(() => occupied(page)).toBe('a1 a2 g8');
  await anki.answer(note, 2);
  await page.waitForTimeout(300);
  expect(await occupied(page)).toBe('a1 a2 g8');

  // Undo: the first card comes back, and it is a new try
  await anki.question(note, 1);
  await expect.poll(() => occupied(page)).toBe('e1 e2 e8');
  await clickSquare(page, 'e4');
  await expect.poll(() => occupied(page)).toBe('d7 e1 e4');
});

test('an app left open by an older template is replaced', async ({ page, bundle }) => {
  const anki = await openReviewer(page, bundle);
  await anki.question(WHITE);
  await expect(page.locator('#board piece').first()).toBeVisible();
  await page.evaluate(() => delete (window as any).__ANKI_CHESS_APP__); // it had other functions
  await anki.question(BLACK);
  await expect.poll(() => facing(page)).toBe('black');
  await expect(page.locator('#board')).toHaveCount(1);
});
