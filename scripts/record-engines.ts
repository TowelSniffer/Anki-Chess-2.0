/**
 * Records real engine output for the tests, which replay it (tests/support/replayEngine.ts), so
 * running them needs no engine. Run it again after an engine update or to add a position:
 *
 *   npm run record:engines -- --stockfish /path/to/stockfish --lc0 /path/to/lc0
 *
 * The built-in engine is always recorded. A native engine without a path keeps its recording.
 * Only the UCI lines the template reads are kept: what engines print as they start can include
 * folder names and hardware.
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Chess } from 'chess.js';
import type { Recording, RecordedSearch } from '../tests/support/replayEngine';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const START = new Chess().fen();
const LINES = 3; // Analysis lines the tests ask Stockfish for

/** Positions looked at in the viewer: [start position, moves played] */
const VIEWER: [string, string][] = [
  [START, ''],
  [START, 'e2e4'],
  [START, 'e2e4 e7e5'],
  ['r3k3/ppp2ppp/8/8/8/8/PPP2PPP/1N2K3 w - - 0 1', ''], // White is worse, and to move
  ['r3k3/ppp2ppp/8/8/8/8/PPP2PPP/1N2K3 b - - 0 1', ''], // Black is better, and to move
  ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', ''], // White mates in 1
  ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'd1d8'], // checkmate
  ['3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', ''], // Black mates in 1
  ['3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', 'd8d1'], // checkmate
  ['7k/Q7/6K1/8/8/8/8/8 b - - 0 1', ''], // Black has one move, and is mated
  ['8/8/8/8/8/6k1/q7/7K w - - 0 1', ''], // White has one move, and is mated
  ['8/4P1k1/8/8/8/8/6K1/8 w - - 0 1', ''], // promotion
  ['7k/8/5K2/8/8/8/8/6Q1 w - - 0 1', 'g1g6'], // stalemate
  [START, 'f2f3 e7e5 g2g4 d8h4'], // checkmate, where Analyse PGN ends
];

/** A line for Analyse PGN: 2. g4 walks into mate in 1 */
const ANALYSE = ['', 'f2f3', 'f2f3 e7e5', 'f2f3 e7e5 g2g4'];

/** Games against the engine: the user's moves, and whether the engine opens (Flip PGN) */
const GAMES = [
  { engineOpens: false, moves: ['e2e4', 'g1f3'] },
  { engineOpens: true, moves: ['c7c6'] },
];

class Engine {
  lines: string[] = [];
  #waiting: (() => void) | null = null;
  #process;

  constructor(command: string, args: string[]) {
    this.#process = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    process.on('exit', () => this.#process.kill()); // also when a recording fails
    this.#process.on('error', (e) => {
      console.error(`Can't start ${command}: ${e.message}`);
      process.exit(1);
    });
    createInterface({ input: this.#process.stdout }).on('line', (line) => {
      this.lines.push(line.trim());
      this.#waiting?.();
    });
  }

  send(...commands: string[]) {
    for (const command of commands) this.#process.stdin.write(`${command}\n`);
  }

  async until(start: string, timeout = 15000) {
    const end = Date.now() + timeout;
    while (!this.lines.some((l) => l.startsWith(start))) {
      if (Date.now() > end) throw new Error(`No "${start}" from the engine`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 200);
        this.#waiting = () => (clearTimeout(timer), resolve());
      });
    }
  }
}

const isUseful = (line: string) =>
  /^bestmove /.test(line) ||
  /^info depth .*score /.test(line) ||
  /^info string (node|[a-h][1-8][a-h][1-8][qrbn]?)\s+\(/.test(line);

/** The first line of an update. Lc0 leaves out "multipv" when there is only one line. */
const isBest = (line: string) => / multipv 1 /.test(line) || (/ pv /.test(line) && !/ multipv /.test(line));

/** Cuts output into updates, each starting at the best line, and keeps the first and last few */
function thin(lines: string[], first: number, last: number): string[][] {
  const updates: string[][] = [];
  for (const line of lines) {
    if (!updates.length || (isBest(line) && updates.at(-1)!.some((l) => / pv /.test(l))))
      updates.push([]);
    updates.at(-1)!.push(line);
  }
  if (updates.length <= first + last) return updates;
  return [...updates.slice(0, first), ...updates.slice(-last)];
}

async function record(file: string, kind: Recording['kind'], command: string, args: string[]) {
  const engine = new Engine(command, args);
  const mcts = kind === 'lc0';
  engine.send('uci');
  await engine.until('uciok');
  const id = engine.lines.find((l) => l.startsWith('id name '))!;
  if (mcts)
    engine.send('setoption name VerboseMoveStats value true', 'setoption name LogLiveStats value true');
  else if (kind === 'stockfish') engine.send('setoption name Threads value 1');
  engine.send('isready');
  await engine.until('readyok');

  const searches: RecordedSearch[] = [];

  /** One search, asked for as engineStore.svelte.ts asks. Returns the engine's move. */
  async function search(startFen: string, moves: string, mode: RecordedSearch['mode'], ms: number) {
    const position =
      (startFen === START ? 'position startpos' : `position fen ${startFen}`) +
      (moves ? ` moves ${moves}` : '');
    const game = new Chess(startFen);
    for (const m of moves.split(' ').filter(Boolean)) game.move(m);
    const multipv = mode === 'viewer' ? (mcts ? game.moves().length || 1 : LINES) : 1;
    const ai = mode === 'ai'; // at the default strength, 2700

    if (mcts) engine.send(`setoption name Temperature value ${ai ? 0.524 : 0}`);
    else {
      engine.send(`setoption name UCI_LimitStrength value ${ai}`);
      if (ai) engine.send('setoption name UCI_Elo value 2700');
    }
    const go = mode === 'viewer' || mode === 'card' || mcts ? 'infinite' : 'movetime';
    engine.send(position, `setoption name MultiPV value ${multipv}`, 'isready');
    engine.lines = [];
    await engine.until('readyok');
    engine.lines = [];
    engine.send(go === 'infinite' ? 'go infinite' : `go movetime ${ms}`);
    let before: string[] = [];
    let endsItself = go === 'movetime';
    if (go === 'infinite') {
      // The first search also loads Lc0's network. When the game is over it says nothing.
      if (game.moves().length) await engine.until('info depth');
      await new Promise((resolve) => setTimeout(resolve, ms));
      // Some engines give their move without waiting for "stop" once there is nothing to search
      endsItself = engine.lines.some((l) => l.startsWith('bestmove'));
      if (!endsItself) {
        before = engine.lines.filter(isUseful);
        engine.lines = [];
        engine.send('stop');
      }
    }
    await engine.until('bestmove');
    const rest = engine.lines.filter(isUseful);
    searches.push({
      position,
      multipv,
      mode,
      go,
      endsItself,
      updates: endsItself ? thin(rest.slice(0, -1), 1, 2) : thin(before, 2, 2),
      end: endsItself ? rest.slice(-1) : rest,
    });
    return rest.at(-1)!.split(' ')[1];
  }

  for (const [fen, moves] of VIEWER) await search(fen, moves, 'viewer', 700);
  for (const moves of ANALYSE) await search(START, moves, 'line', 400);
  await search(START, '', 'card', 400);
  for (const { engineOpens, moves } of GAMES) {
    let played: string[] = [];
    const reply = async () => {
      played.push(await search(START, played.join(' '), 'ai', 500));
      await search(START, played.join(' '), 'ai', 100); // the quick eval of its own move
    };
    if (engineOpens) await reply();
    for (const move of moves) {
      played.push(move);
      await reply();
    }
  }
  engine.send('quit');

  const recording: Recording = { kind, id, searches };
  writeFileSync(new URL(`../tests/recordings/${file}`, import.meta.url), `${JSON.stringify(recording, null, 1)}\n`);
  console.log(`${id.slice(8)}: ${searches.length} searches -> tests/recordings/${file}`);
}

const native = (kind: 'stockfish' | 'lc0') => {
  const path = arg(kind);
  if (path) return record(`${kind}.json`, kind, path, []);
  console.log(`No --${kind}: keeping its recording`);
};

await Promise.all([
  record('stockfish-js.json', 'stockfish-js', process.execPath, [
    'node_modules/stockfish/bin/stockfish-18-lite-single.js',
  ]),
  native('stockfish'),
  native('lc0'),
]);
process.exit(0);
