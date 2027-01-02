import { test, expect } from '@playwright/test';
import { isEngineChapter, opensEngineCard, parseMultiPgn } from '$features/pgn/pgnMulti';
import { openCard, store, turnEngineOn } from './support/card';
import { castlingRights, enginePositionProblem } from '$features/chessJs/positions';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const FEN = '4k3/8/8/8/8/8/8/R3K3 w Q - 0 1';
const PUZZLE = '[ClozeMap "1:0,2:1"]\n[ChapterName "Puzzle"]\n\n1. e4 e5 *';
const ENGINE = `[ChapterName "Engine"]\n[EngineCard "true"]\n[SetUp "1"]\n[FEN "${FEN}"]\n\n*`;
const NOTE = `${PUZZLE}\n\n${ENGINE}`;

test('only the marked chapter of a note is an engine card', () => {
  expect(opensEngineCard(NOTE, 0)).toBe(false);
  expect(opensEngineCard(NOTE, 1)).toBe(true);
  expect(opensEngineCard(NOTE, 9)).toBe(true); // out of range opens the last chapter
  expect(opensEngineCard(PUZZLE, 0)).toBe(false);
  expect(isEngineChapter(ENGINE.replace('true', 'false'))).toBe(false);
});

test('a bare FEN is still an engine card, and gets its own thumbnail', () => {
  expect(opensEngineCard(FEN, 0)).toBe(true);
  expect(parseMultiPgn(FEN)[0].fen).toBe(FEN);
});

test('positions that cannot be played against the engine', () => {
  expect(enginePositionProblem(FEN)).toBeNull();
  expect(enginePositionProblem('8/8/8/8/8/8/8/R3K3 w - - 0 1')).toContain('illegal');
  expect(enginePositionProblem('4k3/8/8/8/8/8/8/4RK2 w - - 0 1')).toContain('king');
  expect(enginePositionProblem('R3k3/7R/8/8/8/8/8/4K3 b - - 0 1')).toContain('over');
});

test('castling rights need the king and rook at home', () => {
  expect(castlingRights('r3k2r/8/8/8/8/8/8/R3K2R', 'qkQK')).toBe('KQkq');
  expect(castlingRights('r3k3/8/8/8/8/8/8/R4K1R', 'KQkq')).toBe('q');
  expect(castlingRights('8/8/8/8/8/8/8/8', 'KQkq')).toBe('');
});

test('an engine swap cut short by the next card leaves the engine off', async ({ page }) => {
  await openCard(page, { pgn: '1. e4 e5 2. Nf3 *', engine: [{ score: 'cp 35', pv: 'd2d4' }] });
  const engine = (key: string) =>
    page.evaluate((key) => (window as any).gameStore.engineStore[key], key);
  await turnEngineOn(page);
  await expect.poll(() => engine('isThinking')).toBe(true);

  // The next card comes while the old engine is still stopping
  await page.evaluate(async () => {
    const w = window as any;
    const swap = w.gameStore.engineStore.setEngineIndex(-1);
    w.updateChessMode('Puzzle');
    w.updateCardKey(99);
    await swap;
  });
  expect(await store(page, 'boardMode')).toBe('Puzzle');
  expect(await engine('enabled')).toBe(false);

  // Even with the engine on, a puzzle has no engine arrows
  const brushes = await page.evaluate(() => {
    const { gameStore } = window as any;
    gameStore.pgnPath = [0];
    const { engineStore } = gameStore;
    engineStore.enabled = true;
    engineStore.getShapes = () => [{ orig: 'd7', dest: 'd5', brush: 'stockfish' }];
    return gameStore.systemShapes.map((s: any) => s.brush);
  });
  expect(brushes).not.toContain('stockfish');
});
