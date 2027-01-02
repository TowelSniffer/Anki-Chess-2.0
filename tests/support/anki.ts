import { test as base, type Page } from '@playwright/test';
import { build } from 'vite';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Plays cards the way Anki's reviewer does, with the bundle Anki gets: one page for the whole
// session, where each side replaces the contents of #qa and runs the template's scripts again.

const root = join(import.meta.dirname, '../..');
const template = (name: string) =>
  readFileSync(join(root, 'src/anki/templates', name), 'utf8');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** The bundle, built once per worker outside the project, where the dev server would see it change */
export const test = base.extend<object, { bundle: string }>({
  bundle: [
    async ({}, use) => {
      const outDir = mkdtempSync(join(tmpdir(), 'chessrs-bundle-'));
      await build({
        root,
        configFile: join(root, 'vite.config.anki.ts'),
        logLevel: 'error',
        build: { outDir, emptyOutDir: true },
      });
      await use(outDir);
      rmSync(outDir, { recursive: true, force: true });
    },
    { scope: 'worker' },
  ],
});

export interface AnkiOptions {
  config?: Record<string, unknown>;
  /** The add-on's engine, which Python keeps running when the page is reloaded */
  native?: boolean;
}

export async function openReviewer(page: Page, bundle: string, { config, native }: AnkiOptions = {}) {
  const opts = { timer: 0, mirror: false, muteAudio: true, animationTime: 100, ...config };
  await page.route('http://anki.test/**', (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!name)
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><div id="qa"></div></body>' });
    const path = join(bundle, name);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
  });

  await page.addInitScript(({ native, version }) => {
    const w = window as any;
    w.testVersion = version; // in the bundle's name
    w.onUpdateHook = [];
    w.engineLog = [];

    /**
     * Gives one line per search: the knight's move in the position it was asked about. As with
     * Stockfish, a position or search sent while it is thinking waits until it is stopped.
     */
    class Engine {
      timer = 0;
      move = '';
      waiting: string[] = [];
      constructor(public say: (line: string) => void) {}
      command(cmd: string) {
        w.engineLog.push(cmd);
        const later = (line: string) => setTimeout(() => this.say(line), 3);
        if (cmd === 'uci') later('uciok');
        else if (cmd === 'isready') later('readyok');
        else if (cmd === 'stop' && this.timer) {
          clearInterval(this.timer);
          this.timer = 0;
          later(`bestmove ${this.move}`);
          this.waiting.splice(0).forEach((c) => this.command(c));
        } else if (this.timer) this.waiting.push(cmd);
        else if (cmd.startsWith('position')) {
          const black = / b /.test(cmd) !== (cmd.split(' moves ')[1]?.split(' ').length ?? 0) % 2 > 0;
          this.move = black ? 'b8a6' : 'b1a3';
        } else if (cmd.startsWith('go')) {
          const line = `info depth 20 multipv 1 score cp 30 nodes 9 nps 9 pv ${this.move}`;
          later(line);
          this.timer = window.setInterval(() => this.say(line), 30);
        }
      }
    }

    if (!native) {
      w.Worker = class {
        onmessage: ((e: { data: string }) => void) | null = null;
        onerror = null;
        engine = new Engine((data) => this.onmessage?.({ data }));
        postMessage(cmd: string) {
          this.engine.command(cmd);
        }
        terminate() {}
      };
      return;
    }
    const engine = new Engine((line) => w.receiveUciMessage?.(line));
    // It is still on the search the last page started, if there was one
    const unfinished = sessionStorage.getItem('test_search');
    if (unfinished) {
      engine.command(unfinished);
      engine.command('go infinite');
    }
    w.pycmd = (message: string) => {
      if (message.startsWith('chessRs:handshake:')) {
        w.ANKI_CHESS_ADDON_INSTALLED = true;
        w.ANKI_CHESS_BRIDGE_VERSION = 2;
        w.ANKI_CHESS_NATIVE_READY = true;
        w.__ADDON_CONFIG_STATE__ = { engines: [{ name: 'Native' }] };
      }
      const command = message.match(/^chessRs:uci:([\s\S]*)$/)?.[1];
      if (!command || command.startsWith('START:')) return;
      for (const line of command.split('\n')) {
        if (line.startsWith('position')) sessionStorage.setItem('test_search', line);
        engine.command(line);
      }
    };
  }, { native, version });
  await page.goto('http://anki.test/');

  /** As reviewer.js does it: new contents, then each script replaced by a copy so that it runs */
  const show = (html: string, cardOrd = 1) =>
    page.evaluate(async ([html, cardOrd]) => {
      const w = window as any;
      w.onUpdateHook = [];
      const qa = document.getElementById('qa')!;
      qa.innerHTML = html;
      for (const old of Array.from(qa.querySelectorAll('script'))) {
        const script = document.createElement('script');
        for (const { name, value } of Array.from(old.attributes)) script.setAttribute(name, value);
        script.textContent = old.textContent;
        const loaded = script.src && new Promise((done) => (script.onload = script.onerror = done));
        old.replaceWith(script);
        await loaded;
      }
      document.body.className = `card card${cardOrd}`; // only now, after the scripts
      w.onUpdateHook.forEach((hook: () => void) => hook());
    }, [html, cardOrd] as const);

  const front = (pgn: string) =>
    template('front.html')
      .replace('{{Type}}', 'Chess')
      .replace('{{Card}}', 'Card 1')
      .replace('{{text:PGN}}', pgn)
      .replace(/{{#textField}}[\s\S]*{{\/textField}}/, '')
      .replace('__VERSION__', version)
      .replace('// __USER_CONFIG__', `window.USER_CONFIG = ${JSON.stringify(opts)};`);

  return {
    /** cardOrd: which of the note's cards, for a note with one for each chapter */
    question: (pgn: string, cardOrd?: number) => show(front(pgn), cardOrd),
    answer: (pgn: string, cardOrd?: number) =>
      show(template('back.html').replace('{{FrontSide}}', front(pgn)), cardOrd),
    /** A card of another note type */
    otherNote: () => show('<p>Capital of France?</p>'),
  };
}

/** The engine arrows really drawn on the board, as the text on them (the chance to win) */
export const drawnEngineArrows = (page: Page) =>
  page.locator('#board svg.cg-shapes line[stroke="#272727"], #board svg.cg-shapes line[stroke="#3d3d3d"]').count();

/** The squares that have a piece on them */
export const occupied = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('#board cg-board piece:not(.ghost)'), (piece) => (piece as any).cgKey)
      .sort()
      .join(' '),
  );

export async function clickSquare(page: Page, square: string) {
  const box = (await page.locator('#board cg-board').boundingBox())!; // White at the bottom
  const x = box.x + (box.width / 8) * ('abcdefgh'.indexOf(square[0]) + 0.5);
  await page.mouse.click(x, box.y + (box.height / 8) * (8 - +square[1] + 0.5));
}
