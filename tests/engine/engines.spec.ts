import { test, expect, type Page } from '@playwright/test';
import { Chess } from 'chess.js';
import { bottomColor, clickSquare, evalBar, expectWhiteShare, openCard, play, showBack, store, turnEngineOn, winChance } from '../support/card';
import { loadRecording, type RecordedSearch, type Recording } from '../support/replayEngine';

// What the template makes of three real engines, replayed from recordings (see
// scripts/record-engines.ts). The expected values are read from the same recordings here,
// separately from the template's own code.

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const START = new Chess().fen();
const engines = [
  { kind: 'stockfish-js', shown: 'Stockfish.js 18 (WASM-Lite)' },
  { kind: 'stockfish', shown: 'Stockfish 18 (Native)' },
  { kind: 'lc0', shown: 'Lc0 v0.32.0 (Native)' },
] as const;

interface Line {
  move: string;
  cp: number | null;
  mate: number | null;
  chance: number; // for the side to move, 0-100
  nodes: number;
}

/** The last word on each line of a search, best first */
function finalLines(search: RecordedSearch): Line[] {
  const lines: Line[] = [];
  const nodes: Record<string, number> = {};
  for (const text of [...search.updates.flat(), ...search.end]) {
    const stats = text.match(/^info string (\w+)\s+\(.*? N:\s*(\d+)/);
    if (stats) nodes[stats[1]] = Number(stats[2]);
    const [, unit, value] = text.match(/ score (cp|mate) (-?\d+)/) ?? [];
    const move = text.match(/ pv (\w+)/)?.[1];
    if (!move) continue;
    const n = Number(value);
    lines[Number(text.match(/ multipv (\d+)/)?.[1] ?? 1) - 1] = {
      move,
      cp: unit === 'cp' ? n : null,
      mate: unit === 'mate' ? n : null,
      chance: unit === 'mate' ? (n > 0 ? 100 : 0) : winChance(n),
      nodes: 0,
    };
  }
  for (const line of lines) line.nodes = (nodes[line.move] ?? 0) / (nodes.node || 1);
  return lines;
}

const find = (recording: Recording, mode: RecordedSearch['mode'], fen: string, moves = '') => {
  const position = (fen === START ? 'position startpos' : `position fen ${fen}`) + (moves && ` moves ${moves}`);
  const search = recording.searches.find((s) => s.mode === mode && s.position === position);
  if (!search) throw new Error(`Not recorded: ${mode}, ${position}`);
  return search;
};

const whiteScore = (line: Line, turn: string) => {
  const sign = turn === 'w' ? 1 : -1;
  if (line.mate !== null) return { mate: true, value: line.mate * sign };
  return { mate: false, value: (line.cp! * sign) / 100 };
};

/** As the top bar writes it: from White's side */
function evalText(line: Line, turn: string) {
  const { mate, value } = whiteScore(line, turn);
  if (mate) return `#${value}`;
  if (Math.abs(value) < 0.005) return '0.00';
  return `${value > 0 ? '+' : ''}${value.toFixed(Math.abs(value) >= 10 ? 1 : 2)}`;
}

/** The engine's arrows on the board, best first */
const engineArrows = (page: Page): Promise<{ move: string; best: boolean; text: string; width: number }[]> =>
  page.evaluate(() =>
    (window as any).gameStore.cg.state.drawable.autoShapes
      .filter((s: any) => /^stockfish/.test(s.brush))
      .map((s: any) => ({
        move: s.orig + s.dest,
        best: s.brush === 'stockfish',
        text: s.label.text,
        width: s.modifiers.lineWidth,
      }))
      .reverse(),
  );

const native = (kind: string) => (kind === 'stockfish-js' ? {} : { addonEngineIndex: 0 });
const pgnOf = (fen: string, moves = '*') => (fen === START ? moves : `[FEN "${fen}"]\n[SetUp "1"]\n\n${moves}`);

const positions = [
  { name: 'the start', fen: START },
  { name: 'White worse, White to move', fen: 'r3k3/ppp2ppp/8/8/8/8/PPP2PPP/1N2K3 w - - 0 1' },
  { name: 'Black better, Black to move', fen: 'r3k3/ppp2ppp/8/8/8/8/PPP2PPP/1N2K3 b - - 0 1' },
  { name: 'White mates in 1', fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1' },
  { name: 'Black mates in 1', fen: '3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1' },
  { name: 'Black is being mated, with one move', fen: '7k/Q7/6K1/8/8/8/8/8 b - - 0 1' },
  { name: 'White is being mated, with one move', fen: '8/8/8/8/8/6k1/q7/7K w - - 0 1' },
  { name: 'a promotion', fen: '8/4P1k1/8/8/8/8/6K1/8 w - - 0 1' },
];

for (const { kind, shown } of engines)
  test.describe(kind, () => {
    const recording = loadRecording(kind);
    const lc0 = kind === 'lc0';
    const config = { ...native(kind), analysisLines: 3, analysisTime: 1 };
    const stopped = (page: Page) =>
      expect.poll(() => page.evaluate(() => (window as any).gameStore.engineStore.isThinking)).toBe(false);

    test.afterEach(async ({ page }) => {
      expect(await page.evaluate(() => (window as any).engineMissing), 'searches that were never recorded').toEqual([]);
    });

    for (const { name, fen } of positions)
      test(`reads ${name}`, async ({ page }) => {
        await openCard(page, { recording, config, pgn: pgnOf(fen) });
        await turnEngineOn(page);
        await expect.poll(() => page.evaluate(() => (window as any).engineSearches.length)).toBeGreaterThan(0);
        await stopped(page);

        const turn = fen.split(' ')[1];
        const lines = finalLines(find(recording, 'viewer', fen));
        const [best] = lines;
        await expect(page.locator('.engine-info')).toContainText(shown);

        // The evaluation, in the bar and in words, whichever way round the board is
        const white = turn === 'w' ? best.chance : 100 - best.chance;
        await expectWhiteShare(page, white);
        await expect(page.locator('.player-bar .eval-text')).toHaveText(evalText(best, turn));
        await page.keyboard.press('Control+f');
        await expect.poll(async () => (await evalBar(page))!.bottom).toBe(turn === 'w' ? 'black' : 'white');
        await expectWhiteShare(page, white);

        // The lines in the panel: the moves, best first
        const rows = page.locator('.engine-container .line:not(.dummy-line)');
        await expect(rows).toHaveCount(lines.length);
        for (const i of [0, lines.length - 1]) {
          const { san } = new Chess(fen).move(lines[i].move);
          await expect(rows.nth(i).locator('.moves')).toHaveText(new RegExp(`^\\s*${san.replace(/[+#=]/g, '\\$&')}(\\s|$)`));
        }
        await expect(page.locator('.nodes-info')).toHaveCount(lc0 ? lines.length : 0);

        // The arrows: every Stockfish line. Lc0 looks at every legal move, so only the ones it
        // spends time on (5% of its search) that are about as good (within 10%).
        const wanted = lc0
          ? lines.filter((l) => l === best || (l.nodes >= 0.05 && best.chance - l.chance <= 10))
          : lines;
        const arrows = await engineArrows(page);
        expect(arrows.map((a) => a.move)).toEqual(wanted.map((l) => l.move.slice(0, 4)));
        expect(arrows.filter((a) => a.best).map((a) => a.move)).toEqual([best.move.slice(0, 4)]);
        for (const [i, line] of wanted.entries()) {
          const { mate, value } = whiteScore(line, turn);
          // Win chance for the side to move, or the mate from White's side
          expect(arrows[i].text).toBe(mate ? `#${value > 0 ? '+' : ''}${value}` : `${Math.round(line.chance)}`);
          expect(arrows[i].width).toBeCloseTo(4 + line.chance / 10, 0);
        }
      });

    test('follows the moves, and arrows never belong to another position', async ({ page }) => {
      await openCard(page, { recording, config, pgn: pgnOf(START, '1. e4 e5 *') });
      await turnEngineOn(page);
      await expect.poll(async () => (await engineArrows(page)).length).toBeGreaterThan(0);
      for (const moves of ['e2e4', 'e2e4 e7e5']) {
        await page.keyboard.press('ArrowRight');
        const fen = await store(page, 'fen');
        const legal = new Chess(fen).moves({ verbose: true }).map((m) => m.from + m.to);
        for (let i = 0; i < 8; i++) {
          for (const { move } of await engineArrows(page)) expect(legal).toContain(move);
          await page.waitForTimeout(40);
        }
        const [best] = finalLines(find(recording, 'viewer', START, moves));
        await expect(page.locator('.player-bar .eval-text')).toHaveText(evalText(best, fen.split(' ')[1]));
        await expect.poll(async () => (await engineArrows(page))[0]?.move).toBe(best.move);
      }
      // Faster than the engine can keep up with
      for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowRight', 'ArrowRight', 'ArrowLeft']) await page.keyboard.press(key);
      const [best] = finalLines(find(recording, 'viewer', START, 'e2e4'));
      await expect(page.locator('.player-bar .eval-text')).toHaveText(evalText(best, 'b'));
      await expect.poll(async () => (await engineArrows(page))[0]?.move).toBe(best.move);
    });

    for (const { name, fen, moves, white, text } of [
      { name: 'White has mated', fen: positions[3].fen, moves: '1. Rd8# *', white: 100, text: 'White Checkmates' },
      { name: 'Black has mated', fen: positions[4].fen, moves: '1... Rd1# *', white: 0, text: 'Black Checkmates' },
      { name: 'stalemate', fen: '7k/8/5K2/8/8/8/8/6Q1 w - - 0 1', moves: '1. Qg6 *', white: 50, text: '' },
    ])
      test(`when the game is over: ${name}`, async ({ page }) => {
        await openCard(page, { recording, config, pgn: pgnOf(fen, moves) });
        await page.keyboard.press('ArrowRight');
        await turnEngineOn(page);
        await page.waitForTimeout(1300);
        await stopped(page);
        await expectWhiteShare(page, white);
        expect(await engineArrows(page)).toEqual([]);
        if (text) await expect(page.locator('.checkmate-msg')).toHaveText(text);
        await page.keyboard.press('Control+f');
        await expectWhiteShare(page, white);
      });

    test('Analyse PGN writes the evals and marks the blunder', async ({ page }) => {
      await openCard(page, { recording, config: { ...config, analysisLines: 3 }, pgn: pgnOf(START, '1. f3 e5 2. g4 Qh4# *') });
      await turnEngineOn(page);
      await expect.poll(async () => (await engineArrows(page)).length).toBeGreaterThan(0);
      const moves = await page.evaluate(async () => {
        const { gameStore } = window as any;
        await gameStore.batch.analyseLine();
        return gameStore.rootGame.moves.map((m: any) => ({ eval: m.commentDiag?.eval, nag: [...(m.nag ?? [])] }));
      });
      const played = ['f2f3', 'f2f3 e7e5', 'f2f3 e7e5 g2g4'];
      for (const [i, moveList] of played.entries()) {
        const [best] = finalLines(find(recording, 'line', START, moveList));
        expect(moves[i].eval).toBe(evalText(best, i % 2 ? 'w' : 'b'));
      }
      expect(moves[2].eval).toBe('#-1');
      expect(moves[1].nag).toEqual([]);
      expect(moves[2].nag).toEqual(['$4']);
    });

    for (const flipPgn of [false, true])
      test(`a game against it, ${flipPgn ? 'the engine opening (Flip PGN)' : 'you opening'}`, async ({ page }) => {
        await openCard(page, {
          recording,
          boardMode: 'Puzzle',
          pgn: START,
          config: { ...config, flipPgn, aiEval: true, aiMoveTime: 0.3, aiElo: 2700 },
        });
        expect(await store(page, 'boardMode')).toBe('AI');
        expect(await bottomColor(page)).toBe(flipPgn ? 'black' : 'white');

        const played: string[] = [];
        const engineReplies = async () => {
          const reply = find(recording, 'ai', START, played.join(' ')).end.at(-1)!.split(' ')[1];
          played.push(reply);
          await expect.poll(() => page.evaluate(() => (window as any).gameStore.currentMove?.historyUci)).toBe(played.join(' '));
          // The bar shows the position it left you
          const [best] = finalLines(find(recording, 'ai', START, played.join(' ')));
          await expectWhiteShare(page, played.length % 2 ? 100 - best.chance : best.chance);
          expect(await engineArrows(page)).toEqual([]); // no hints
        };
        if (flipPgn) await engineReplies();
        for (const move of flipPgn ? ['c7c6'] : ['e2e4', 'g1f3']) {
          played.push(move);
          await play(page, move.slice(0, 2), move.slice(2));
          await engineReplies();
        }

        const { options } = await page.evaluate(() => (window as any).engineSearches.at(-1));
        if (lc0) expect(Number(options.Temperature)).toBeCloseTo(0.52, 1);
        else expect(options).toMatchObject({ UCI_LimitStrength: 'true', UCI_Elo: '2700' });
      });

    test('analysis after a game against it is at full strength', async ({ page }) => {
      await openCard(page, {
        recording,
        boardMode: 'Puzzle',
        pgn: START,
        config: { ...config, aiMoveTime: 0.3 },
      });
      await play(page, 'e2', 'e4');
      await expect.poll(() => store(page, 'currentPathKey')).toBe('1');
      await page.waitForTimeout(300);
      await showBack(page);
      await page.evaluate(() => {
        const w = window as any;
        w.engineSearches = [];
        w.gameStore.pgnPath = [];
      });
      if (!(await page.evaluate(() => (window as any).gameStore.engineStore.enabled))) await turnEngineOn(page);
      await expect.poll(() => page.evaluate(() => (window as any).engineSearches.length)).toBeGreaterThan(0);
      const { options } = await page.evaluate(() => (window as any).engineSearches.at(-1));
      if (lc0) expect(Number(options.Temperature)).toBe(0);
      else expect(options.UCI_LimitStrength ?? 'false').toBe('false');
    });
  });

test.describe('one click on a square plays the engine\'s best move to it', () => {
  const knights = '4k3/8/8/8/8/8/3N1N2/4K3 w - - 0 1'; // both can go to e4
  const lines = (...moves: string[]) => moves.map((pv, i) => ({ score: `cp ${300 - i}`, pv }));
  const lastMove = (page: Page) =>
    page.evaluate(() => (window as any).gameStore.currentMove?.historyUci ?? '');
  const ready = (page: Page) => expect.poll(async () => (await engineArrows(page)).length).toBeGreaterThan(0);

  for (const [best, second] of [['f2e4', 'd2e4'], ['d2e4', 'f2e4']])
    for (const first of [[], ['e1e2']])
      test(`${[...first, best, second].join(', ')}`, async ({ page }) => {
        await openCard(page, { pgn: pgnOf(knights), config: { analysisLines: 3 }, engine: lines(...first, best, second, 'e1d1').slice(0, 3) });
        await turnEngineOn(page);
        await ready(page);
        await clickSquare(page, 'e4');
        await expect.poll(() => lastMove(page)).toBe(best);
      });

  test('but a move in the PGN still comes first', async ({ page }) => {
    await openCard(page, { pgn: pgnOf(knights, '1. Nde4 *'), config: { analysisLines: 2 }, engine: lines('f2e4', 'd2e4') });
    await turnEngineOn(page);
    await ready(page);
    await clickSquare(page, 'e4');
    await expect.poll(() => lastMove(page)).toBe('d2e4');
  });

  test('a promotion takes its best piece', async ({ page }) => {
    await openCard(page, { recording: loadRecording('stockfish-js'), pgn: pgnOf(positions[7].fen), config: { analysisLines: 3 } });
    await turnEngineOn(page);
    await ready(page);
    await clickSquare(page, 'e8');
    await expect.poll(() => lastMove(page)).toBe('e7e8q');
  });

  for (const singleClickMove of [true, false])
    test(`moves Lc0 ranks but draws no arrow for, singleClickMove ${singleClickMove}`, async ({ page }) => {
      const recording = loadRecording('lc0');
      await openCard(page, { recording, pgn: pgnOf(START, '1. e4 e5 *'), config: { addonEngineIndex: 0, analysisTime: 1, singleClickMove } });
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await turnEngineOn(page);
      await ready(page);
      expect((await engineArrows(page)).map((a) => a.move.slice(2))).not.toContain('e2');
      const best = finalLines(find(recording, 'viewer', START, 'e2e4 e7e5')).find((l) => l.move.endsWith('e2'))!;
      await expect.poll(() => page.evaluate(() => (window as any).gameStore.engineStore.isThinking)).toBe(false);
      await clickSquare(page, 'e2'); // four pieces can go there
      await page.waitForTimeout(300);
      expect(await lastMove(page)).toBe(singleClickMove ? `e2e4 e7e5 ${best.move}` : 'e2e4 e7e5');
      expect(await page.evaluate(() => (window as any).engineMissing.length)).toBe(singleClickMove ? 1 : 0);
    });
});
