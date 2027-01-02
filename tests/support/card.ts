import { expect, type Page } from '@playwright/test';
import { installReplay, type Recording } from './replayEngine';

export type EngineLine = { score: string; pv: string }; // score as UCI writes it: "cp 35", "mate -3"

export interface CardOptions {
  config?: Record<string, unknown>;
  pgn?: string;
  boardMode?: 'Puzzle' | 'Viewer';
  mirrorState?: 'original' | 'original_mirror' | 'invert' | 'invert_mirror';
  /** What randomOrientation's coin toss gives: true turns the board round */
  randomTurns?: boolean;
  /** What the engine reports, from the side to move, as UCI engines do */
  engine?: EngineLine[];
  /** Or a real engine's recorded output (see replayEngine.ts) */
  recording?: Recording;
}

/** Opens a card in the dev server with a stand-in engine that reports exactly the given lines */
export async function openCard(page: Page, { recording, ...options }: CardOptions = {}) {
  if (recording) await installReplay(page, recording);
  await page.addInitScript((o) => {
    const w = window as any;
    w.USER_CONFIG = { timer: 0, mirror: !!o.mirrorState, animationTime: 100, muteAudio: true, ...o.config };
    w.DEV_OVERRIDES = { boardMode: o.boardMode ?? 'Viewer', pgn: o.pgn, mirrorState: o.mirrorState };
    if (o.randomTurns !== undefined) Math.random = () => (o.randomTurns ? 0 : 0.99);

    if (o.recorded) return; // installReplay brings its own engine
    w.engineLines = o.engine ?? [];
    w.engineLog = [];
    w.Worker = class {
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror = null;
      terminate() {}
      say(data: string) {
        setTimeout(() => this.onmessage?.({ data }), 5);
      }
      postMessage(cmd: string) {
        w.engineLog.push(cmd);
        const best = () => this.say(`bestmove ${w.engineLines[0]?.pv.split(' ')[0] ?? '(none)'}`);
        if (cmd === 'uci') this.say('uciok');
        else if (cmd === 'isready') this.say('readyok');
        else if (cmd === 'stop') best();
        else if (cmd.startsWith('go')) {
          // As Stockfish does when the game is over: a score, but no move
          if ((w.gameStore?.isGameOver ?? false) && !cmd.includes('movetime')) {
            this.say('info depth 0 score cp 0');
            return this.say('bestmove (none)');
          }
          w.engineLines.forEach((line: { score: string; pv: string }, i: number) =>
            this.say(
              `info depth 20 seldepth 24 multipv ${i + 1} score ${line.score} nodes 1000 nps 100000 pv ${line.pv}`,
            ),
          );
          if (cmd.includes('movetime')) best();
        }
      }
    };
  }, { ...options, recorded: !!recording });
  await page.goto('/?review', { waitUntil: 'commit' });
  await page.waitForFunction(() => !!(window as any).gameStore?.cg);
  await expect(page.locator('#board piece').first()).toBeVisible();
}

export const store = (page: Page, key: string) =>
  page.evaluate((key) => (window as any).gameStore[key], key);

/** Plays a move with two clicks */
export async function play(page: Page, from: string, to: string) {
  await clickSquare(page, from);
  await clickSquare(page, to);
}

export const showBack = (page: Page) =>
  page.evaluate(() => (window as any).__ANKI_CHESS_APP__.setBoardMode('Viewer'));

interface ShownCard {
  pgn: string;
  /** The back of a card; otherwise the front of a new one */
  back?: boolean;
  chapterIdx?: number;
  userText?: string;
}

/** Shows a card in the app that is open, as Anki's page does (showCard in anki/runningApp.ts) */
export const showCard = (page: Page, { pgn, back = false, chapterIdx = 0, userText = '' }: ShownCard) =>
  page.evaluate((card) => (window as any).__ANKI_CHESS_APP__.showCard(card), {
    rawPgn: pgn,
    boardMode: back ? 'Viewer' : 'Puzzle',
    isAnswerSide: back,
    chapterIdx,
    userText,
  });

export const nextCard = (page: Page, pgn: string) => showCard(page, { pgn });

/** Where the pieces stand on the board, and where the game says they should */
export const pieces = (page: Page) =>
  page.evaluate(() => {
    const { cg, fen } = (window as any).gameStore;
    return { board: cg.getFen() as string, game: fen.split(' ')[0] as string };
  });

export const turnEngineOn = (page: Page) => page.locator('button[title^="Turn Engine On"]').click();

/** The colour really at the bottom of the screen, from where the pieces are */
export const bottomColor = (page: Page) =>
  page.evaluate(() => {
    const y = (color: string) =>
      document.querySelector(`#board cg-board piece.king.${color}`)!.getBoundingClientRect().y;
    return y('white') > y('black') ? 'white' : 'black';
  });

/**
 * The evaluation bar around the board as drawn. `white` is how much of it is white (0-100),
 * which should be White's winning chance whichever way round the board is.
 */
export const evalBar = (page: Page) =>
  page.evaluate(() => {
    const wrapper = document.querySelector<HTMLElement>('.board-wrapper')!;
    const fill = wrapper.querySelector<HTMLElement>('.eval-fill');
    if (!wrapper.classList.contains('analysisMode') || !fill) return null;
    const top = 100 + parseFloat(fill.style.transform.match(/,\s*(-?[\d.e-]+)%/)![1]);
    const css = getComputedStyle(wrapper);
    const isWhite = (name: string) => {
      const value = css.getPropertyValue(name).trim();
      if (/#eaeaea|234, 234, 234/.test(value)) return true;
      if (/#0f0f0f|15, 15, 15/.test(value)) return false;
      throw new Error(`${name} is ${value}: neither white nor black`);
    };
    if (isWhite('--bar-top-color') === isWhite('--bar-bottom-color')) throw new Error('one-coloured bar');
    return {
      white: isWhite('--bar-top-color') ? top : 100 - top,
      bottom: isWhite('--bar-bottom-color') ? 'white' : 'black',
    };
  });

/** The bar once it has stopped moving */
export async function settledBar(page: Page) {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await evalBar(page));
      const still = now === last;
      last = now;
      return still;
    }, { intervals: [150] })
    .toBe(true);
  return (await evalBar(page))!;
}

export async function expectWhiteShare(page: Page, white: number) {
  await expect
    .poll(async () => {
      const bar = await evalBar(page);
      return bar && Math.round(bar.white);
    }, { message: `the bar should be ${Math.round(white)}% white` })
    .toBe(Math.round(white));
}

/** White's winning chance (0-100) for a score in centipawns from White's side */
export const winChance = (cp: number) => 100 / (1 + 10 ** (-cp / 400));

/** Clicks a square with the mouse, whichever way round the board is */
export async function clickSquare(page: Page, square: string) {
  const box = (await page.locator('#board cg-board').boundingBox())!;
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const white = (await store(page, 'orientation')) === 'white';
  await page.mouse.click(
    box.x + ((white ? file : 7 - file) + 0.5) * (box.width / 8),
    box.y + ((white ? 7 - rank : rank) + 0.5) * (box.height / 8),
  );
}
