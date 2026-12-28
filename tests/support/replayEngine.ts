import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** One search, as recorded by scripts/record-engines.ts */
export interface RecordedSearch {
  position: string; // the "position ..." command
  multipv: number;
  // Analysis, Analyse PGN, a move in a game against the engine, or the look it takes at an
  // engine card before the first move
  mode: 'viewer' | 'line' | 'ai' | 'card';
  go: 'infinite' | 'movetime';
  endsItself: boolean; // it gave its move without being told to stop
  updates: string[][]; // what it printed while thinking
  end: string[]; // what it printed when stopped or out of time, up to "bestmove"
}

export interface Recording {
  kind: 'stockfish-js' | 'stockfish' | 'lc0';
  id: string;
  searches: RecordedSearch[];
}

export const loadRecording = (kind: Recording['kind']): Recording =>
  JSON.parse(readFileSync(new URL(`../recordings/${kind}.json`, import.meta.url), 'utf8'));

/**
 * Puts a recorded engine in the page. The built-in one answers as a Web Worker; native ones
 * answer through the add-on's bridge (pycmd in, receiveUciMessage out), as ipc.py does.
 * A search that was never recorded lands in window.engineMissing instead of being made up.
 */
export async function installReplay(page: Page, recording: Recording) {
  await page.addInitScript((recording) => {
    const w = window as any;
    w.engineLog = []; // every command sent to the engine
    w.engineMissing = [];
    w.engineSearches = []; // each search, with the options in force when it started

    class Replay {
      options: Record<string, string> = {};
      position = '';
      running: { timers: number[]; end: string[] } | null = null;
      constructor(public say: (lines: string[]) => void) {}

      command(cmd: string) {
        w.engineLog.push(cmd);
        const later = (lines: string[]) => setTimeout(() => this.say(lines), 2);
        const option = cmd.match(/^setoption name (.+?) value (.*)$/);
        if (cmd === 'uci') later([recording.id, 'uciok']);
        else if (cmd === 'isready') later(['readyok']);
        else if (option) this.options[option[1]] = option[2];
        else if (cmd.startsWith('position ')) this.position = cmd;
        else if (cmd.startsWith('go ')) this.go(cmd);
        else if (cmd === 'stop') this.finish();
      }

      go(cmd: string) {
        const multipv = Number(this.options.MultiPV ?? 1);
        const go = cmd.split(' ')[1];
        w.engineSearches.push({ position: this.position, cmd, options: { ...this.options } });
        const ai = this.options.UCI_LimitStrength === 'true' || Number(this.options.Temperature) > 0;
        const matches = recording.searches.filter(
          (s) => s.position === this.position && s.multipv === multipv && s.go === go,
        );
        const found = matches.find((s) => (s.mode === 'ai') === ai) ?? matches[0];
        if (!found) w.engineMissing.push(`${this.position} | MultiPV ${multipv} | ${cmd}`);
        const updates = found?.updates ?? [];
        const search = { timers: [] as number[], end: found?.end ?? ['bestmove (none)'] };
        this.running = search;
        updates.forEach((lines, i) =>
          search.timers.push(window.setTimeout(() => this.say(lines), 5 + i * 30)),
        );
        if (found?.endsItself)
          search.timers.push(window.setTimeout(() => this.finish(), 10 + updates.length * 30));
      }

      finish() {
        if (!this.running) return; // engines ignore "stop" when idle
        const { timers, end } = this.running;
        this.running = null;
        timers.forEach(clearTimeout);
        setTimeout(() => this.say(end), 2);
      }
    }

    if (recording.kind === 'stockfish-js') {
      w.Worker = class {
        onmessage: ((e: { data: string }) => void) | null = null;
        onerror = null;
        engine = new Replay((lines) => lines.forEach((data) => this.onmessage?.({ data })));
        postMessage(cmd: string) {
          this.engine.command(cmd);
        }
        terminate() {}
      };
      return;
    }

    const lc0 = recording.kind === 'lc0';
    w.__ADDON_CONFIG_STATE__ = {
      engines: [
        {
          name: recording.kind,
          is_mcts: lc0,
          custom_options: lc0 ? { Threads: { value: 2 } } : { Threads: { value: 1 }, UCI_LimitStrength: { value: 'false' } },
        },
      ],
    };
    let engine: Replay | null = null;
    w.pycmd = (message: string) => {
      if (message.startsWith('chessRs:handshake:')) {
        w.ANKI_CHESS_ADDON_INSTALLED = true;
        w.ANKI_CHESS_BRIDGE_VERSION = 2;
        w.ANKI_CHESS_NATIVE_READY = true;
      }
      if (!message.startsWith('chessRs:uci:')) return;
      const command = message.slice('chessRs:uci:'.length);
      if (command.startsWith('START:')) {
        engine ??= new Replay((lines) => lines.forEach((line) => w.receiveUciMessage?.(line)));
        engine.command('uci');
      } else if (command === 'STOP') engine = null;
      else command.split('\n').forEach((c) => engine?.command(c));
    };
  }, recording);
}
