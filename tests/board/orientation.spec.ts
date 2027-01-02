import { test, expect } from '@playwright/test';
import { bottomColor, evalBar, expectWhiteShare, nextCard, openCard, play, settledBar, showBack, store } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

// No castling rights, so Mirror can swap the colours. The first move's saved eval is clearly
// good for White; Mirror's "invert" has to turn it into the same thing for Black.
const cards = {
  w: '[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n[SetUp "1"]\n\n1. e4 {[%eval 3.0]} Kd7 {[%eval #5]} 2. Ke2 *',
  b: '[FEN "4k3/4p3/8/8/8/8/4P3/4K3 b - - 0 1"]\n[SetUp "1"]\n\n1... Kd7 {[%eval 3.0]} 2. e4 {[%eval #5]} e5 *',
};
const other = (color: string) => (color === 'white' ? 'black' : 'white');

for (const toMove of ['w', 'b'] as const)
  for (const mirrorState of ['original', 'invert'] as const)
    for (const flipPgn of [false, true])
      for (const randomTurns of [undefined, false, true]) {
        const random = randomTurns === undefined ? 'off' : randomTurns ? 'turned' : 'not turned';
        test(`${toMove} to move, ${mirrorState}, flipPgn ${flipPgn}, random ${random}`, async ({ page }) => {
          await openCard(page, {
            boardMode: 'Puzzle',
            pgn: cards[toMove],
            mirrorState,
            randomTurns,
            config: { flipPgn, randomOrientation: randomTurns !== undefined },
          });

          const first = (toMove === 'w') !== (mirrorState === 'invert') ? 'white' : 'black';
          // Flip PGN: the first move is the opponent's, so you play the other colour
          const player = flipPgn ? other(first) : first;
          const bottom = randomTurns ? other(player) : player;

          // Front
          expect(await store(page, 'playerColor')).toBe(player);
          await expect.poll(() => bottomColor(page)).toBe(bottom);
          await expect.poll(() => store(page, 'currentPathKey')).toBe(flipPgn ? '0' : '');
          expect(await page.evaluate(() => (window as any).gameStore.cg.state.movable.color)).toBe(player);
          const barColor = await page.evaluate(() =>
            getComputedStyle(document.querySelector('.board-wrapper')!).getPropertyValue('--border-color').trim(),
          );
          // Random orientation must not say which side you play until it is solved
          const colors = { white: /234, 234, 234|eaeaea/, black: /15, 15, 15|0f0f0f/, grey: /192, 192, 192|c0c0c0/ };
          expect(barColor).toMatch(colors[randomTurns === undefined ? (player as 'white' | 'black') : 'grey']);

          // Back: same side down, and the bar follows it
          await showBack(page);
          await expect.poll(() => bottomColor(page)).toBe(bottom);
          const good = mirrorState === 'invert' ? 'black' : 'white';
          await page.evaluate(() => ((window as any).gameStore.pgnPath = [1]));
          await expectWhiteShare(page, good === 'white' ? 100 : 0); // forced mate
          expect((await evalBar(page))!.bottom).toBe(bottom);
          await page.evaluate(() => ((window as any).gameStore.pgnPath = [0]));
          const before = await settledBar(page);
          const goodShare = good === 'white' ? before.white : 100 - before.white;
          expect(goodShare, `[%eval 3.0] is good for ${good}`).toBeGreaterThan(80);
          expect(goodShare).toBeLessThan(95);

          // Turning the board by hand turns the bar with it
          await page.keyboard.press('Control+f');
          await expect.poll(() => bottomColor(page)).toBe(other(bottom));
          await expectWhiteShare(page, before.white);
          expect((await evalBar(page))!.bottom).toBe(other(bottom));
        });
      }

test('the next card forgets how the last one was turned', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: cards.w, randomTurns: true, config: { flipPgn: true, randomOrientation: true } });
  await expect.poll(() => bottomColor(page)).toBe('white'); // flipped, then turned back
  await page.evaluate(() => {
    (window as any).USER_CONFIG = { ...(window as any).USER_CONFIG, flipPgn: false, randomOrientation: false };
    // Settings belong to a card template, so the next card is from another one
    (window as any).CARD_CONFIG = { modelName: 'Chess', cardName: 'Card 2' };
    (window as any).__ANKI_CHESS_APP__.refreshUserConfig();
  });
  await nextCard(page, cards.w);
  await expect.poll(() => bottomColor(page)).toBe('white');
  expect(await store(page, 'playerColor')).toBe('white');
  await expect.poll(() => store(page, 'currentPathKey')).toBe('');
});

test('playBothSides ignores flipPgn: you play every move', async ({ page }) => {
  await openCard(page, { boardMode: 'Puzzle', pgn: cards.w, config: { flipPgn: true, playBothSides: true } });
  expect(await store(page, 'boardMode')).toBe('Study');
  expect(await bottomColor(page)).toBe('white');
  await page.waitForTimeout(700);
  expect(await store(page, 'currentPathKey')).toBe('');
  await play(page, 'e2', 'e4');
  await play(page, 'e8', 'd7');
  await expect.poll(() => store(page, 'currentPathKey')).toBe('1');
});
