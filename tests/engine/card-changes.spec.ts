import { test, expect } from '@playwright/test';
import { openCard, store, turnEngineOn } from '../support/card';
import { loadRecording } from '../support/replayEngine';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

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
    w.__ANKI_CHESS_APP__.showCard({
      rawPgn: '1. e4 e5 2. Nf3 *', boardMode: 'Puzzle', chapterIdx: 0, userText: '', isAnswerSide: false,
    });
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

test('what the engine still says about an earlier card is ignored', async ({ page }) => {
  await openCard(page, { pgn: '1. e4 e5 2. Nf3 *', engine: [{ score: 'cp 35', pv: 'd2d4' }] });
  await turnEngineOn(page);
  const thinking = () => page.evaluate(() => (window as any).gameStore.engineStore.isThinking);
  await expect.poll(thinking).toBe(true);
  const commands: string[] = await page.evaluate(() => (window as any).engineLog);
  expect(commands.indexOf('stop')).toBeGreaterThan(-1); // ends a search left running
  expect(commands.indexOf('stop')).toBeLessThan(commands.findIndex((c) => c.startsWith('go')));

  const stale = await page.evaluate(async () => {
    const w = window as any;
    const { engineStore } = w.gameStore;
    await engineStore.stopAndClear();
    await engineStore.stop();
    engineStore.engineAnalysis.clear();
    w.__CHESS_WORKER__.onmessage({ data: 'info depth 9 multipv 1 score cp 9 nodes 1 nps 1 pv a2a3' });
    w.__CHESS_WORKER__.onmessage({ data: 'bestmove a2a3' });
    return engineStore.engineAnalysis.size;
  });
  expect(stale).toBe(0);
});

test('the built-in engine goes by its own name after a native one', async ({ page }) => {
  await openCard(page, {
    pgn: '1. e4 e5 2. Nf3 *',
    config: { addonEngineIndex: 0 },
    recording: loadRecording('lc0'),
  });
  const name = () => page.evaluate(() => (window as any).gameStore.engineStore.getEngineName);
  await page.waitForTimeout(100); // the add-on's handshake
  await turnEngineOn(page);
  await expect.poll(name).toMatch(/lc0/i);

  await page.evaluate(() => {
    const w = window as any;
    w.Worker = class {
      onmessage: ((e: { data: string }) => void) | null = null;
      terminate() {}
      postMessage(cmd: string) {
        const reply = { uci: 'uciok', isready: 'readyok', stop: 'bestmove e2e4' }[cmd];
        if (reply) setTimeout(() => this.onmessage?.({ data: reply }), 5);
      }
    };
  });
  await page.evaluate(async () => {
    const { gameStore } = window as any;
    gameStore.getUserConfig.addonEngineIndex = -1;
    await gameStore.engineStore.setEngineIndex(-1);
  });
  await expect.poll(name).toMatch(/^Stockfish\.js/);
});
