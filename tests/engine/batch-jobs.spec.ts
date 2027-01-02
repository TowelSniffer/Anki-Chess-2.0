// The jobs that send the engine over many positions: Analyse PGN, and building a tree.
// The stand-in engine gives every move the score the test lists, so what ends up in the PGN
// can be told beforehand.
import { test, expect, type Page } from '@playwright/test';
import { openCard, showCard, store, turnEngineOn } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

/** Scores for the side to move, by the moves played so far. '*' is for all other moves. */
type Scores = Record<string, Record<string, string>>;

async function open(page: Page, pgn: string, scores: Scores, config: Record<string, unknown> = {}) {
  await openCard(page, {
    pgn,
    config: { analysisLines: 1, analysisTime: 30, batchMoveTime: 0.1, ...config },
  });
  await page.evaluate((scores) => {
    const w = window as any;
    w.searches = [];
    w.Worker = class {
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror = null;
      position = '';
      isBusy = false;
      best = '';
      terminate() {}
      say(...lines: string[]) {
        setTimeout(() => lines.forEach((data) => this.onmessage?.({ data })), 2);
      }
      postMessage(cmd: string) {
        if (cmd === 'uci') this.say('uciok');
        else if (cmd === 'isready') this.say('readyok');
        else if (cmd.startsWith('position')) this.position = cmd.split(' moves ')[1] ?? '';
        else if (cmd === 'stop' && this.isBusy) this.end();
        else if (cmd.startsWith('go')) {
          this.isBusy = true;
          w.searches.push(this.position);
          const table = (scores as Scores)[this.position] ?? {};
          const allowed = cmd.split('searchmoves ')[1]?.split(' ') ?? Object.keys(table);
          const worth = (move: string) => {
            const [unit, value] = (table[move] ?? table['*'] ?? 'cp -900').split(' ');
            if (unit === 'cp') return Number(value);
            return Number(value) > 0 ? 1e5 - Number(value) : -1e5 - Number(value);
          };
          const best = (this.best =
            [...allowed].filter((m) => m !== '*').sort((a, b) => worth(b) - worth(a))[0] ?? 'a2a3');
          const score = table[best] ?? table['*'] ?? 'cp -900';
          this.say(`info depth 20 multipv 1 score ${score} nodes 9 nps 9 pv ${best}`);
          if (cmd.includes('movetime'))
            setTimeout(() => this.isBusy && this.best === best && this.end(), 15);
        }
      }
      end() {
        this.isBusy = false;
        this.say(`bestmove ${this.best}`);
      }
    };
  }, scores);
  await turnEngineOn(page);
  await expect.poll(() => page.evaluate(() => (window as any).searches.length)).toBe(1);
}

const jobs = {
  line: (page: Page) => page.evaluate(() => (window as any).gameStore.batch.analyseLine()),
  /** heroOnly: the other side gets one reply */
  tree: (page: Page, depth: number, heroOnly = true) =>
    page.evaluate(
      ([maxDepth, heroOnly]) => {
        const { batch, turn } = (window as any).gameStore;
        return batch.buildTree({
          maxDepth,
          moveTime: 50,
          margin: 30,
          heroOnly,
          heroColor: turn,
          engineIndex: -2,
        });
      },
      [depth, heroOnly] as const,
    ),
};
/** The game in short: moves with their evals and nags, variations in brackets */
const tree = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const line = (moves: any[]): string =>
      moves
        .map((m) => {
          const notes = [m.commentDiag?.eval, ...(m.nag ?? [])].filter(Boolean).join(' ');
          const variations = (m.variations ?? []).map((v: any[]) => ` (${line(v)})`).join('');
          return m.san + (notes && `{${notes}}`) + variations;
        })
        .join(' ');
    return line((window as any).gameStore.rootGame.moves);
  });

test('a tree: every good move for one side, the best reply for the other', async ({ page }) => {
  await open(page, '1. e4 *', {
    '': { e2e4: 'cp 40', d2d4: 'cp 25', c2c4: 'cp 5' },
    e2e4: { e7e5: 'cp -30', c7c5: 'cp -35' },
    d2d4: { d7d5: 'cp -20' },
    'e2e4 e7e5': { g1f3: 'cp 30', f1c4: 'cp 28' },
    'd2d4 d7d5': { c2c4: 'mate 3', g1f3: 'cp 20' },
  });
  await jobs.tree(page, 3);
  expect(await tree(page)).toBe(
    'e4{+0.40} (d4{+0.25} d5{+0.20} c4{#3}) e5{+0.30} Nf3{+0.30} (Bc4{+0.28})',
  );
  expect(await store(page, 'pgnPath')).toEqual([]);
  await expect.poll(() => page.evaluate(() => (window as any).searches.at(-1))).toBe(''); // live again
});

test('a tree for Black, both sides branching, from the middle of the game', async ({ page }) => {
  await open(page, '1. e4 e5 2. Nf3 *', {
    e2e4: { c7c5: 'cp -10', e7e5: 'cp -20', e7e6: 'cp -90' },
    'e2e4 c7c5': { g1f3: 'cp 10', b1c3: 'cp 0' },
    'e2e4 e7e5': { g1f3: 'cp 20' },
  });
  await page.evaluate(() => void ((window as any).gameStore.pgnPath = [0]));
  await jobs.tree(page, 2, false);
  expect(await tree(page)).toBe('e4 e5{+0.20} (c5{+0.10} Nf3{+0.10} (Nc3{0.00})) Nf3{+0.20}');
});

test('another card while the tree is built: its game is left alone', async ({ page }) => {
  await open(page, '1. e4 *', { '': { e2e4: 'cp 40', d2d4: 'cp 25', c2c4: 'cp 20' } });
  const done = jobs.tree(page, 4, false);
  await expect.poll(() => page.evaluate(() => (window as any).searches.length)).toBeGreaterThan(5);
  // The engine is on again at once
  await showCard(page, { pgn: '[EngineCard "true"]\n\n*' });
  await done;
  await page.waitForTimeout(200);
  expect(await store(page, 'boardMode')).toBe('AI');
  expect(await tree(page)).toBe('');
});

test('analysing a line grades every move, the last one too', async ({ page }) => {
  await open(page, '1. e4 e5 2. Qh5 *', {
    '': { e2e4: 'cp 20' },
    e2e4: { e7e5: 'cp -20' },
    'e2e4 e7e5': { g1f3: 'cp 30' },
    'e2e4 e7e5 d1h5': { b8c6: 'cp 400' },
  });
  await jobs.line(page);
  expect(await tree(page)).toBe('e4{+0.20} e5{+0.30} Qh5{-4.00 $4}');
  expect(await store(page, 'pgnPath')).toEqual([2]);
});

test('one job at a time', async ({ page }) => {
  await open(page, '1. e4 e5 *', { '': { e2e4: 'cp 20' }, e2e4: { e7e5: 'cp -20' } });
  const done = jobs.tree(page, 2);
  await jobs.line(page);
  expect(await store(page, 'pgnPath')).toEqual([]);
  await done;
  expect(await tree(page)).toBe('e4{+0.20} e5{+0.20}');
});

test('what the engine found goes into the saved PGN, variations included', async ({ page }) => {
  await open(page, '1. e4 (1. d4 d5) 1... e5 *', {
    '': { e2e4: 'cp 20' },
    e2e4: { e7e5: 'mate -4' },
    d2d4: { d7d5: 'mate 2' },
  });
  for (const path of [[0], [0, 'v', 0, 0]]) {
    await page.evaluate((path) => void ((window as any).gameStore.pgnPath = path), path);
    await page.waitForTimeout(100);
  }
  const pgn: string = await page.evaluate(() => (window as any).gameStore.exportCurrentPgn());
  expect(pgn.match(/\[%eval [^\]]+\]/g)).toEqual(['[%eval +0.20]', '[%eval #5]', '[%eval #-2]']);
});

test('from the menu: the dialog, and stopping it', async ({ page }) => {
  await open(page, '1. e4 *', { '': { e2e4: 'cp 40' } });
  test.setTimeout(10000);
  // The engine's menu is the button after Pause
  await page.locator('button[title^="Toggle Pause"]').locator('xpath=following::button[1]').click();
  await page.getByText('Build Adaptive Tree').click();
  const dialog = page.getByRole('dialog', { name: 'Build Tree' });
  await dialog.getByRole('button', { name: 'Run Search' }).click();
  await expect(page.getByText('Calculating Tree...')).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByText('Calculating Tree...')).toHaveCount(0);
  expect(await tree(page)).toMatch(/^e4\{\+0\.40\}/);
});
