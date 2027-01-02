// The add-on's PGN editor: a window of its own, opened on a note or on nothing.
import { expect, type Page } from '@playwright/test';
import { REQUIRED_BRIDGE_VERSION } from '../../src/anki/addon';
import { occupied, openReviewer, test } from '../support/anki';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const game = (name: string, fen: string, moves: string) =>
  `[Event "${name}"]\n[FEN "${fen}"]\n[SetUp "1"]\n\n${moves} *`;
const pawns = game('one', '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', '1. e4 Kd7');
const rooks = game('two', '6k1/8/8/8/8/8/R7/K7 w - - 0 1', '1. Ra4 Kf7');

async function openEditor(page: Page, bundle: string, pgn: string, chapter = 0) {
  await openReviewer(page, bundle);
  await page.evaluate(
    ([pgn, chapter, bridge]) => {
      const w = window as any;
      w.ANKI_CHESS_BRIDGE_VERSION = bridge;
      w.__EDITOR_PGN__ = pgn;
      w.__EDITOR_CHAPTER__ = chapter;
      w.USER_CONFIG = { muteAudio: true, animationTime: 100, singleClickMove: true };
      document.body.innerHTML = '<div id="chessRs-root" data-mode="pgn-editor"></div>';
      const script = document.createElement('script');
      script.src = `./_chessRs${w.testVersion}.js`;
      document.body.append(script);
    },
    [pgn, chapter, REQUIRED_BRIDGE_VERSION] as const,
  );
  await expect(page.locator('#board piece').first()).toBeVisible();
}
const loadPgn = (page: Page, pgn: string) =>
  page.evaluate((pgn) => (window as any).__ANKI_CHESS_APP__.loadPgn(pgn), pgn);

test('opens on the chapter asked for, and a loaded PGN on its first', async ({ page, bundle }) => {
  await openEditor(page, bundle, `${pawns}\n\n${rooks}`, 1);
  await expect.poll(() => occupied(page)).toBe('a1 a2 g8');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => occupied(page)).toBe('a1 a4 g8');
  for (let i = 0; i < 2; i++) {
    await loadPgn(page, `${pawns}\n\n${rooks}`); // also when it is the same again
    await expect.poll(() => occupied(page)).toBe('e1 e2 e8');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => occupied(page)).toBe('e1 e4 e8');
  }
});

test('a PGN that starts after its first move', async ({ page, bundle }) => {
  await openEditor(page, bundle, `[_Flip "true"]\n${pawns}`);
  await expect.poll(() => occupied(page)).toBe('e1 e4 e8');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => occupied(page)).toBe('e1 e2 e8');
});
