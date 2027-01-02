import type { Color } from 'chess.js';
import type { CustomPgnMove, PgnPath } from '$Types/ChessStructs';
import type { GameStore } from '$stores/gameStore.svelte';
import type { EnginePosition } from '$stores/engineStore.svelte';
import { openPosition } from '$features/chessJs/positions';
import { writeEval } from '$features/pgn/evalText';
import { addNag } from '$features/pgn/nags';
import { classifyMove } from '$features/pgn/pgnParsing';
import { GoodMoves } from './goodMoves';
import { saveMoveEval, saveStartEval, setMoveEval } from './moveEvals';

export interface TreeOptions {
  /** How many moves deep */
  maxDepth: number;
  /** ms for each move that is looked at */
  moveTime: number;
  /** How many centipawns a move may be worse than the best one */
  margin: number;
  /** Only branches on heroColor's moves. The other side gets its best reply. */
  heroOnly: boolean;
  heroColor: Color;
  engineIndex: number;
}

/**
 * The jobs that send the engine over many positions and write what it finds into the PGN.
 *
 * They run one at a time, on the batch engine from the settings or one chosen for the job,
 * and hand back to the user's own engine and the position on the board afterwards.
 */
export class BatchAnalysis {
  /** What is running */
  job = $state<'line' | 'tree' | null>(null);

  #store: GameStore;
  #isStopped = false;
  /** The game the job was started on: never write into another */
  #game: GameStore['rootGame'];

  constructor(store: GameStore) {
    this.#store = store;
  }

  /** Ends the job. What it has found so far stays. */
  stop() {
    if (!this.job) return;
    this.#isStopped = true;
    this.#store.engineStore.stop(); // Don't wait out the move being thought about
  }

  /**
   * Walks forward from the current move, evaluating each position and tagging the move with its
   * evaluation and a quality NAG.
   *
   * Stops at the end of the line, or as soon as the user takes over: the position is changed by
   * hand (navigation, a new move, another chapter), the engine is switched off, or analysis is
   * paused/resumed.
   */
  async analyseLine() {
    const store = this.#store;
    const { engineStore } = store;
    if (!store.currentMove && !store.hasNext) return;

    const wasPaused = engineStore.paused;
    const moveTime = Math.max(0.1, Number(store.getUserConfig.batchMoveTime) || 0.4) * 1000;
    // The position this run expects to be on; only its own next() call moves it
    let expectedPath = store.currentPathKey;

    /** False when the user took over, and the run should end */
    const evaluate = async (pos: EnginePosition) => {
      await engineStore.requestMove(pos, moveTime);
      return (
        !this.#isOver && store.currentPathKey === expectedPath && engineStore.paused === wasPaused
      );
    };

    await this.#run('line', store.getUserConfig.batchEngineIndex, async () => {
      // A move is graded by comparing the evaluation before and after it, so the first move
      // needs the position before it evaluated too (an engine swap clears old results)
      const first = store.currentMove;
      if (first && engineStore.getCachedWinChance(first.before) === undefined) {
        const uciMoves = first.historyUci.split(' ').slice(0, -1).join(' ');
        if (!(await evaluate({ fen: first.before, startFen: store.startFen, uciMoves }))) return;
      }

      while (true) {
        const isOver = store.isCheckmate || store.isStalemate; // nothing to evaluate
        if (!isOver && !(await evaluate(store.enginePosition))) return;

        // Written down now: the stored analysis is cleared when the engine is swapped back
        if (store.currentMove) this.#grade(store.currentMove);
        else if (store.rootGame) saveStartEval(store.rootGame, store.startFen, engineStore);

        if (!store.hasNext) return;
        store.next();
        expectedPath = store.currentPathKey;
      }
    });
  }

  /** Adds the best moves from the current position to the PGN, and the best replies to those */
  async buildTree(options: TreeOptions) {
    const store = this.#store;

    await this.#run('tree', options.engineIndex, async () => {
      await this.#explore(store.enginePosition, store.pgnPath, options.maxDepth, options);
      // The moves were added one by one: work out what depends on the whole tree
      if (store.rootGame === this.#game) store.tree.refresh();
    });
  }

  // --- Private ---

  /** The job should end: it was stopped, or what it works on is gone */
  get #isOver() {
    const { engineStore, rootGame } = this.#store;
    return this.#isStopped || !engineStore.enabled || rootGame !== this.#game;
  }

  async #run(name: 'line' | 'tree', engineIndex: number, job: () => Promise<void>) {
    const store = this.#store;
    if (this.job || !store.engineStore.enabled || !store.rootGame || !store.canAnalyse) return;

    this.job = name;
    this.#isStopped = false;
    this.#game = store.rootGame;
    try {
      await store.engineStore.withEngine(engineIndex, job);
    } finally {
      this.job = null;
      this.#game = undefined;
      store.analysePosition();
    }
  }

  #grade(move: CustomPgnMove) {
    const { engineStore } = this.#store;
    saveMoveEval(move, engineStore);

    const before = engineStore.getCachedWinChance(move.before);
    const after = engineStore.getCachedWinChance(move.after);
    if (before === undefined || after === undefined) return; // 0 is a real chance: being mated
    const nag = classifyMove(before, after);
    if (nag) addNag(move, nag);
  }

  /** path: the move that led to the position */
  async #explore(pos: EnginePosition, path: PgnPath, depth: number, options: TreeOptions) {
    const chess = openPosition(pos.fen);
    if (depth <= 0 || chess.isGameOver()) return;
    const turn = chess.turn();

    for (const { uci, score } of await this.#findGoodMoves(pos, options)) {
      if (this.#isOver) return;
      const move = this.#store.tree.addOnce(chess.move(uci), path);
      chess.undo();
      setMoveEval(move, writeEval(turn === 'w' ? score.value : -score.value, score.isMate));

      const uciMoves = pos.uciMoves ? `${pos.uciMoves} ${uci}` : uci;
      await this.#explore({ ...pos, fen: move.after, uciMoves }, move.pgnPath, depth - 1, options);
    }
  }

  /** The moves that are about as good as the best, or only the best for the side that gets one */
  async #findGoodMoves(pos: EnginePosition, options: TreeOptions) {
    const good = new GoodMoves(options.margin);
    const chess = openPosition(pos.fen);
    const isOneEnough = options.heroOnly && chess.turn() !== options.heroColor;
    let moves = chess.moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion ?? ''));

    while (moves.length) {
      const best = await this.#store.engineStore.findBest(
        pos,
        moves,
        options.moveTime,
        (score, depth) => good.isClear(score, depth),
      );
      if (this.#isOver) return [];
      if (!best || !good.add(best.uci, best.score) || isOneEnough) break;
      moves = moves.filter((uci) => uci !== best.uci);
    }
    return good.found;
  }
}
