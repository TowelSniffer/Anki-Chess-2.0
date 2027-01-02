// Starting, stopping and losing the engine: what the template does around a search, rather than
// with its results. The stand-in engine can be made slow, mute or unstable, and it notes down
// anything a real engine would trip over.
import { test, expect, type Page } from '@playwright/test';
import {
  openCard,
  showBack,
  showCard,
  store,
  turnEngineOn,
  type CardOptions,
} from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const PGN = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *';
const ENGINE_CARD = '[EngineCard "true"]\n\n*';

/** What the stand-in engine does. Change it with `engine(page, {...})`. */
interface Behaviour {
  readyDelay: number; // ms before it says it is ready
  stopDelay: number; // ms before it gives its move when told to stop
  isMute: boolean; // never answers "stop"
  crashes: number; // how many more searches end in a crash
}

async function open(page: Page, options: CardOptions = {}, behaviour: Partial<Behaviour> = {}) {
  await openCard(page, {
    pgn: PGN,
    ...options,
    config: {
      analysisLines: 1,
      analysisTime: 30,
      batchMoveTime: 0.1,
      aiMoveTime: 0.2,
      aiDelayTime: 50,
      ...options.config,
    },
  });
  await page.evaluate((behaviour) => {
    const w = window as any;
    w.engine = { readyDelay: 5, stopDelay: 5, isMute: false, crashes: 0, ...behaviour };
    w.searches = []; // the position of each
    w.mistakes = [];
    w.Worker = class {
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror = null;
      isGone = false;
      position = '';
      search = 0; // the one it is on: 1, 2...
      isReady = false;
      terminate() {
        this.isGone = true;
      }
      say(data: string, delay = 2) {
        setTimeout(() => !this.isGone && this.onmessage?.({ data }), delay);
      }
      finish(search: number, delay: number) {
        setTimeout(() => {
          if (this.isGone || this.search !== search) return;
          this.search = 0;
          const moves = this.position.split(' moves ')[1]?.split(' ').length ?? 0;
          this.onmessage?.({ data: moves % 2 ? 'bestmove e7e5' : 'bestmove e2e4' });
        }, delay);
      }
      postMessage(cmd: string) {
        if (this.isGone) return;
        if (this.search && /^(go|position)/.test(cmd)) w.mistakes.push(`"${cmd}" during a search`);
        if (!this.isReady && cmd.startsWith('go')) w.mistakes.push('"go" before it was ready');
        if (cmd === 'uci') this.say('uciok');
        else if (cmd === 'isready') {
          setTimeout(() => (this.isReady = true), w.engine.readyDelay);
          this.say('readyok', w.engine.readyDelay + 1);
        } else if (cmd.startsWith('position')) this.position = cmd;
        else if (cmd === 'stop' && this.search && !w.engine.isMute)
          this.finish(this.search, w.engine.stopDelay);
        else if (cmd.startsWith('go')) {
          w.searches.push(this.position.replace(/^position startpos( moves )?/, ''));
          const search = (this.search = w.searches.length);
          if (w.engine.crashes > 0) {
            w.engine.crashes--;
            return this.say('RuntimeError: unreachable', 10);
          }
          // The score says which search it came from
          for (let depth = 1; depth < 4; depth++)
            setTimeout(() => {
              if (this.search === search)
                this.say(
                  `info depth ${depth} multipv 1 score cp ${search} nodes 9 nps 9 pv a2a3`,
                  0,
                );
            }, depth * 10);
          const time = Number(cmd.match(/movetime (\d+)/)?.[1]);
          if (time) this.finish(search, time);
        }
      }
    };
  }, behaviour);
}

const engine = (page: Page, behaviour: Partial<Behaviour>) =>
  page.evaluate((behaviour) => Object.assign((window as any).engine, behaviour), behaviour);
const searches = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).searches);
const enabled = (page: Page) => page.evaluate(() => (window as any).gameStore.engineStore.enabled);
const isThinking = (page: Page) =>
  page.evaluate(() => (window as any).gameStore.engineStore.isThinking);
const goTo = (page: Page, path: number[]) =>
  page.evaluate((path) => void ((window as any).gameStore.pgnPath = path), path);
const toggle = (page: Page) =>
  page.evaluate(() => {
    const { gameStore } = window as any;
    gameStore.engineStore.toggle({
      fen: gameStore.fen,
      startFen: gameStore.startFen,
      uciMoves: gameStore.currentMove?.historyUci ?? '',
    });
  });

/** Which search the evaluation of the position on the board came from, as its position */
const shownSearch = (page: Page) =>
  page.evaluate(() => {
    const { gameStore, searches } = window as any;
    const line = gameStore.engineStore.engineAnalysis.get(gameStore.fen)?.lines[0];
    return line ? searches[line.scoreRaw - 1] : null;
  });

const E4 = 'e2e4';
const E5 = 'e2e4 e7e5';
const NF3 = 'e2e4 e7e5 g1f3';
const NC6 = 'e2e4 e7e5 g1f3 b8c6';

test.afterEach(async ({ page }) => {
  expect(await page.evaluate(() => (window as any).mistakes)).toEqual([]);
});

async function openThinking(page: Page, options?: CardOptions, behaviour?: Partial<Behaviour>) {
  await open(page, options, behaviour);
  await turnEngineOn(page);
  await expect.poll(() => searches(page)).toHaveLength(1);
}

test('moving on faster than the engine can stop: only the last position is looked at', async ({
  page,
}) => {
  await openThinking(page, {}, { stopDelay: 150 });
  for (const path of [[0], [1], [2], [3]]) {
    await goTo(page, path);
    await page.waitForTimeout(20);
  }
  await expect.poll(() => shownSearch(page)).toBe(NC6);
  expect(await searches(page)).toEqual(['', NC6]);
});

test('moving on while the engine starts', async ({ page }) => {
  await open(page, {}, { readyDelay: 200 });
  await turnEngineOn(page);
  await goTo(page, [0]);
  await page.waitForTimeout(20);
  await goTo(page, [1]);
  await expect.poll(() => shownSearch(page)).toBe(E5);
  expect(await searches(page)).toEqual([E5]);
});

test('turned off while it starts, and on again', async ({ page }) => {
  await open(page, {}, { readyDelay: 150 });
  await toggle(page);
  await page.waitForTimeout(30);
  await toggle(page);
  await page.waitForTimeout(300);
  expect(await searches(page)).toEqual([]);

  await toggle(page);
  await page.waitForTimeout(30);
  await toggle(page);
  await toggle(page);
  await expect.poll(() => shownSearch(page)).toBe('');
  expect(await searches(page)).toHaveLength(1);
});

test('turned off and on while it is still stopping', async ({ page }) => {
  await openThinking(page, {}, { stopDelay: 100 });
  await toggle(page);
  await toggle(page);
  await expect.poll(() => searches(page)).toHaveLength(2);
  await goTo(page, [0]);
  await expect.poll(() => shownSearch(page)).toBe(E4);
});

test('a position asked for right after stopping is not forgotten', async ({ page }) => {
  await openThinking(page, {}, { stopDelay: 50 });
  await page.evaluate(() => {
    const { gameStore } = window as any;
    gameStore.engineStore.stop();
    gameStore.pgnPath = [0];
  });
  await expect.poll(() => shownSearch(page)).toBe(E4);
});

test('pausing and resuming', async ({ page }) => {
  await openThinking(page, {}, { stopDelay: 50 });
  const pause = page.locator('button[title^="Toggle Pause"]');
  await pause.click();
  await goTo(page, [0]);
  await page.waitForTimeout(150);
  expect(await searches(page)).toEqual(['']);
  await pause.click();
  await expect.poll(() => shownSearch(page)).toBe(E4);
});

test.describe('changing engine', () => {
  const swap = (page: Page) =>
    page.evaluate(() => void (window as any).gameStore.engineStore.switchEngine());

  test('during a search: the position is looked at again, by the new one', async ({ page }) => {
    await openThinking(page, {}, { stopDelay: 50 });
    await goTo(page, [0]);
    await expect.poll(() => shownSearch(page)).toBe(E4);
    await swap(page);
    await expect.poll(() => searches(page)).toEqual(['', E4, E4]);
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...(window as any).gameStore.engineStore.engineAnalysis.values()].map(
            (a: any) => a.lines[0]?.scoreRaw,
          ),
        ),
      )
      .toEqual([3]);
  });

  test('and moving on before the old one has stopped', async ({ page }) => {
    await openThinking(page, {}, { stopDelay: 100 });
    await swap(page);
    await goTo(page, [1]);
    await expect.poll(() => shownSearch(page)).toBe(E5);
    await page.waitForTimeout(200);
    expect((await searches(page)).at(-1)).toBe(E5);
  });

  test('while it starts', async ({ page }) => {
    await open(page, {}, { readyDelay: 100 });
    await turnEngineOn(page);
    await page.waitForTimeout(30);
    await swap(page);
    await expect.poll(() => shownSearch(page)).toBe('');
  });
});

test.describe('asking for a move', () => {
  const ask = (page: Page, count: number) =>
    page.evaluate((count) => {
      const { gameStore } = window as any;
      const pos = { fen: gameStore.fen, startFen: gameStore.startFen, uciMoves: '' };
      const moves = Array.from({ length: count }, () => gameStore.engineStore.requestMove(pos, 50));
      const giveUp = new Promise((resolve) => setTimeout(() => resolve('no answer'), 1500));
      return Promise.all(moves.map((move) => Promise.race([move, giveUp])));
    }, count);

  test('takes over from the analysis', async ({ page }) => {
    await openThinking(page, {}, { stopDelay: 50 });
    expect(await ask(page, 1)).toEqual(['e2e4']);
  });

  test('twice at once: both get an answer', async ({ page }) => {
    await openThinking(page);
    const [first, second] = await ask(page, 2);
    expect(first).not.toBe('no answer'); // it may be that there is none
    expect(second).toBe('e2e4');
  });

  test('of an engine that crashes: it is tried again', async ({ page }) => {
    await openThinking(page);
    await engine(page, { crashes: 1 });
    expect(await ask(page, 1)).toEqual(['e2e4']);
  });
});

test.describe('a crash', () => {
  const error = (page: Page) => page.locator('.popup-content', { hasText: 'Engine Error' });

  test('once: the engine is started again and carries on', async ({ page }) => {
    await openThinking(page);
    await engine(page, { crashes: 1 });
    await goTo(page, [0]);
    await expect.poll(() => shownSearch(page)).toBe(E4);
    await goTo(page, [1]);
    await expect.poll(() => shownSearch(page)).toBe(E5);
    await expect(error(page)).toHaveCount(0);
  });

  test('every time: it gives up and says so, until it is turned on again', async ({ page }) => {
    await openThinking(page);
    await engine(page, { crashes: 99 });
    await goTo(page, [0]);
    await expect(error(page)).toBeVisible();
    await page.waitForTimeout(200);
    const tries = (await searches(page)).length;
    expect(tries).toBeLessThan(6);
    await goTo(page, [1]); // doesn't start it all over
    await page.waitForTimeout(200);
    expect(await searches(page)).toHaveLength(tries);
    expect(await isThinking(page)).toBe(false);

    await engine(page, { crashes: 0 });
    await toggle(page);
    await toggle(page);
    await expect.poll(() => shownSearch(page)).toBe(E5);
    await expect(error(page)).toHaveCount(0);
  });
});

test('an engine that has gone quiet is started again', async ({ page }) => {
  await openThinking(page);
  await engine(page, { isMute: true });
  await goTo(page, [0]);
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    const w = window as any;
    w.engine.isMute = false;
    w.__CHESS_WORKER__.search = 0; // it lost track of the search
  });
  await expect.poll(() => shownSearch(page), { timeout: 8000 }).toBe(E4);
});

test('an engine that dies during a timed search: whoever waits for it goes on', async ({
  page,
}) => {
  await openThinking(page, { config: { batchMoveTime: 0.3 } });
  await page.evaluate(() => void (window as any).gameStore.batch.analyseLine());
  await expect.poll(async () => (await searches(page)).at(-1)).toBe(E4);
  await page.evaluate(() => void ((window as any).__CHESS_WORKER__.isGone = true));
  await expect
    .poll(() => page.evaluate(() => !!(window as any).gameStore.batch.job), { timeout: 10000 })
    .toBe(false);
  expect(await store(page, 'pgnPath')).toEqual([5]);
});

test.describe('the next card', () => {
  for (const [name, behaviour] of [
    ['starts', { readyDelay: 150 }],
    ['stops', { stopDelay: 150 }],
  ] as const)
    test(`comes while the engine ${name}: it stays off`, async ({ page }) => {
      await open(page, {}, behaviour);
      await turnEngineOn(page);
      if (name === 'stops') await expect.poll(() => searches(page)).toHaveLength(1);
      await showCard(page, { pgn: '1. d4 d5 *' });
      const before = (await searches(page)).length;
      await page.waitForTimeout(400);
      expect(await searches(page)).toHaveLength(before);
      expect(await enabled(page)).toBe(false);
      expect(await isThinking(page)).toBe(false);

      await showBack(page);
      await turnEngineOn(page);
      await expect.poll(() => shownSearch(page)).toBe('');
    });

  test('is a game against the engine: it opens once, on the new board', async ({ page }) => {
    await openThinking(page, { config: { flipPgn: true } }, { stopDelay: 100 });
    await showCard(page, { pgn: ENGINE_CARD });
    await expect.poll(() => store(page, 'boardMode')).toBe('AI');
    await expect.poll(() => store(page, 'pgnPath')).toEqual([0]);
    await expect.poll(() => isThinking(page)).toBe(false);
    await page.waitForTimeout(300);
    expect(await store(page, 'pgnPath')).toEqual([0]);
  });

  test('is the same game again, while the engine is thinking about its move', async ({ page }) => {
    await open(page, { config: { flipPgn: true, aiMoveTime: 0.4 } }, { stopDelay: 50 });
    await showCard(page, { pgn: ENGINE_CARD });
    await expect.poll(() => searches(page)).toHaveLength(1);
    await page.waitForTimeout(100);
    const asked = Date.now();
    await showCard(page, { pgn: ENGINE_CARD });
    await expect.poll(() => store(page, 'pgnPath')).toEqual([0]);
    expect(Date.now() - asked).toBeGreaterThan(400); // its own time to think, not a leftover move
    await page.waitForTimeout(300);
    expect(await store(page, 'pgnPath')).toEqual([0]);
  });
});

test.describe('analysing the whole line', () => {
  const start = (page: Page) =>
    page.evaluate(() => void (window as any).gameStore.batch.analyseLine());
  const isRunning = (page: Page) => page.evaluate(() => !!(window as any).gameStore.batch.job);

  test('looks at every position, then at the one it ends on', async ({ page }) => {
    await openThinking(page);
    await start(page);
    await expect.poll(() => isRunning(page), { timeout: 8000 }).toBe(false);
    expect(await store(page, 'pgnPath')).toEqual([5]);
    await expect
      .poll(async () => (await searches(page)).at(-1))
      .toBe('e2e4 e7e5 g1f3 b8c6 f1b5 a7a6');
  });

  test('stopped half way: back to the position on the board', async ({ page }) => {
    await openThinking(page, { config: { batchMoveTime: 0.3 } }, { stopDelay: 50 });
    await start(page);
    await expect.poll(() => store(page, 'pgnPath')).toEqual([0]);
    await page.evaluate(() => (window as any).gameStore.batch.stop());
    await expect.poll(() => isRunning(page)).toBe(false);
    await page.waitForTimeout(600);
    expect(await store(page, 'pgnPath')).toEqual([0]);
    expect((await searches(page)).at(-1)).toBe(E4);
    expect(await isThinking(page)).toBe(true); // the live analysis
  });

  test('the engine turned off half way', async ({ page }) => {
    await openThinking(page, { config: { batchMoveTime: 0.3 } });
    await start(page);
    await expect.poll(() => store(page, 'pgnPath')).toEqual([0]);
    await toggle(page);
    await expect.poll(() => isRunning(page)).toBe(false);
    const before = (await searches(page)).length;
    await page.waitForTimeout(500);
    expect(await searches(page)).toHaveLength(before);
    expect(await isThinking(page)).toBe(false);
  });
});

test('cancelling a tree build ends it at once', async ({ page }) => {
  await openThinking(page);
  await page.evaluate(() => {
    const w = window as any;
    w.built = false;
    w.gameStore.batch
      .buildTree({ maxDepth: 4, moveTime: 300, margin: 900, heroOnly: false, engineIndex: -2 })
      .then(() => (w.built = true));
  });
  await expect.poll(async () => (await searches(page)).length).toBeGreaterThan(1);
  await page.evaluate(() => (window as any).gameStore.batch.stop());
  await expect.poll(() => page.evaluate(() => (window as any).built), { timeout: 1000 }).toBe(true);
});

test('lines keep coming in after another chapter was opened', async ({ page }) => {
  await open(page, { pgn: `${PGN}\n\n[Event "two"]\n\n1. d4 d5 *` });
  await turnEngineOn(page);
  await expect.poll(() => shownSearch(page)).toBe('');
  await page.waitForTimeout(60); // its later lines are waiting for their turn on the screen
  await page.evaluate(() => (window as any).gameStore.setActiveGame(1));
  if (!(await enabled(page))) await toggle(page);
  await goTo(page, [0]);
  await expect.poll(() => shownSearch(page)).toBe('d2d4');
});
