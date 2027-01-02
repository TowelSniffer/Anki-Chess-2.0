import { winChance as cpWinChance } from '$features/pgn/evalText';
import { NULL_UCI } from '$features/pgn/augmentPgn';
import type { CustomShape } from '$Types/ChessStructs';
import type { UserConfigOpts } from '$Types/UserConfig';
import type { BoardModes } from '$Types/ChessStructs';
import { SvelteMap } from 'svelte/reactivity';
import { Chess, DEFAULT_POSITION, type Square } from 'chess.js';
import { isEnginePosition } from '$features/chessJs/positions';
import {
  EngineSession,
  type Search,
  type SearchResult,
} from '$features/engine/engineSession.svelte';
import { untrack } from 'svelte';
import { BUILT_IN_ENGINE_NAME } from '$anki/engineTransport.svelte';
import { addonConfig } from '$anki/pageData';

export interface AnalysisScore {
  uci: string;
  score: number;
  isMate: boolean;
}

interface AnalysisLine {
  id: number;
  scoreRaw: number;
  scoreNormalized: number;
  isMate: boolean;
  winChance: number;
  pvRaw: string;
  pvSan: string;
  firstMove: { from: Square; to: Square; san: string } | null;
  nodes: number;
  depth: number;
  policy?: number;
}

interface EngineAnalysis {
  lines: AnalysisLine[];
  nps: number;
  totalNodes: number;
}

export interface EnginePosition {
  fen: string;
  startFen: string;
  uciMoves: string;
}

/** batchEngineIndex value meaning "whichever engine is active" */
export const SAME_AS_ACTIVE_ENGINE = -2;

/** How often the lines on screen change while the engine is thinking (ms) */
const UPDATE_INTERVAL = 500;
/** How late an engine that keeps its own time may be before it is told to stop (ms) */
const OVERTIME = 1000;

/**
 * The user's engine: whether it is on, what it is asked, and what its answers mean.
 * Starting, stopping and taking turns is up to EngineSession.
 */
export class EngineStore {
  // --- State variables ---
  enabled = $state(false);
  paused = $state(false);

  engineAnalysis = $state(new SvelteMap<string, EngineAnalysis>());

  engineError = $state<string | null>(null);
  activeEngineType = $state<string>('Loading Engine...');

  // --- Internal State ---

  #getConfig: () => UserConfigOpts;
  #getBoardMode: () => BoardModes;
  #engineName = $state<string>(BUILT_IN_ENGINE_NAME);
  #session = new EngineSession({
    getEngineIndex: () => this.activeEngineIndex,
    getOptions: () => this.#engineOptions(),
    onName: (name) => (this.#engineName = name),
    onType: (type) => (this.activeEngineType = type),
    onError: (message, isFatal) => {
      this.engineError = message;
      if (isFatal) this.activeEngineType = 'Failed';
    },
  });
  /** Engine borrowed for a batch job (see withEngine); the saved setting is left untouched */
  #borrowed: { index: number } | null = null;
  /** What the user is looking at, also while the engine is busy with something else */
  #livePos: EnginePosition | null = null;

  // What the search that is running has said so far
  #currentPos: EnginePosition | null = null;
  #currentFenLegalMoves = $state(1);
  #currentNps = 0;
  #totalNodes = 0;
  #lineBuffer = new Map<number, AnalysisLine>();
  #mctsNodeBuffer = new Map<string, { nodes: number; policy: number }>();
  #updateTimeout: number | undefined;
  #lastUpdate = 0;

  constructor(getConfig: () => UserConfigOpts, getBoardMode: () => BoardModes) {
    this.#getConfig = getConfig;
    this.#getBoardMode = getBoardMode;
  }

  /*
   * Getters
   */

  // --- User Config ---
  get #config() {
    return this.#getConfig();
  }

  get #addonConfig() {
    return addonConfig();
  }

  get #boardMode() {
    return this.#getBoardMode();
  }

  get analysisThinkingTime() {
    let analysisTime = this.#config.analysisTime;
    if (this.#boardMode === 'AI') analysisTime = this.#config.aiMoveTime;
    return analysisTime * 1000;
  }

  get engineMultiPv() {
    if (this.#boardMode === 'AI') return 1;
    if (this.isMCTS) return this.#currentFenLegalMoves;
    return this.#config.analysisLines;
  }

  // Computed property to determine the effective index
  get activeEngineIndex() {
    const configInx = this.#borrowed?.index ?? this.#config.addonEngineIndex;
    if (configInx !== null && configInx >= 0) {
      const engines = this.#addonConfig.engines ?? [];
      const isAddonEngine = engines[configInx];
      if (!isAddonEngine) return -1;

      return configInx;
    }

    return configInx ?? -1;
  }

  /** The engine is being started, or started again */
  get isStarting() {
    return this.#session.status === 'starting';
  }

  /** The engine is busy with a search, or still stopping one */
  get isThinking() {
    return this.#session.isSearching;
  }

  get getEngineName() {
    return this.isStarting ? 'Loading Engine...' : this.#engineName;
  }

  get localEngines(): any[] {
    return this.#addonConfig.engines ?? [];
  }

  get isMCTS() {
    if (!this.#session.isNative) return false;
    const engines = this.#addonConfig.engines ?? [];
    const activeEngine = engines[this.activeEngineIndex];
    if (!activeEngine) return false;
    return !!activeEngine.is_mcts;
  }

  getCachedWinChance(fen: string): number | undefined {
    const cached = this.engineAnalysis.get(fen);
    if (!cached || cached.lines.length === 0) return;

    const bestLine = cached.lines[0];
    const winChance = bestLine.winChance;

    return winChance;
  }

  getCachedEval(fen: string): string | undefined {
    const cached = this.engineAnalysis.get(fen);
    if (!cached || cached.lines.length === 0) return undefined;

    const bestLine = cached.lines[0];

    if (bestLine.isMate) {
      return `#${bestLine.scoreNormalized}`;
    }

    const val = bestLine.scoreNormalized / 100;
    return val > 0 ? `+${val.toFixed(2)}` : `${val.toFixed(2)}`;
  }

  /** The engine's highest ranked move to a square, if it has looked at one */
  getBestMoveTo(fen: string, square: Square): string | undefined {
    if (!this.enabled) return undefined;
    const lines = this.engineAnalysis.get(fen)?.lines ?? []; // best first
    return lines.find((line) => line.firstMove?.to === square)?.firstMove?.san;
  }

  getCachedAnalysis(fen: string): EngineAnalysis | undefined {
    return this.engineAnalysis.get(fen);
  }

  get #currentFen(): string {
    return this.#currentPos?.fen || DEFAULT_POSITION;
  }

  // --- Computed Arrows ---

  /*
   * METHODS
   */

  // --- Public ---

  getShapes(fen: string): CustomShape[] {
    if (!this.enabled) return [];

    const engineAnalysis = this.getCachedAnalysis(fen);
    if (!engineAnalysis) return [];

    let linesToDraw = [...engineAnalysis.lines];

    // Filter Leela arrows by comparable win rates AND minimum node/policy visits
    if (this.isMCTS && linesToDraw.length > 0) {
      const bestLine = linesToDraw.find((l) => l.id === 1);
      const totalNodes = engineAnalysis.totalNodes;

      if (bestLine) {
        const bestWinChance = bestLine.winChance;
        const threshold = 10;
        const minNodePercentage = 0.05;
        const minTotalNodes = 500; // Threshold before trusting MCTS distribution

        linesToDraw = linesToDraw.filter((line) => {
          if (line.id === 1) return true; // Always keep the best move

          const activeWinChance = line.winChance;
          const meetsWinThreshold = bestWinChance - activeWinChance <= threshold;
          let meetsNodeThreshold = false;
          if (totalNodes < minTotalNodes) {
            // If policy hasn't arrived yet, keep secondary arrows hidden to prevent the flash
            meetsNodeThreshold =
              line.policy !== undefined ? line.policy / 100 >= minNodePercentage : false;
          } else {
            // Switch to actual node distribution once MCTS is stable
            meetsNodeThreshold = totalNodes === 0 || line.nodes / totalNodes >= minNodePercentage;
          }

          return meetsWinThreshold && meetsNodeThreshold;
        });
      }
    }

    // Reverse it so the Best Move (ID 1) is drawn last (on top)
    linesToDraw = linesToDraw.reverse();

    return linesToDraw
      .map((line) => {
        if (!line.firstMove) return null;
        const turn = this.#currentFen.split(' ')[1];
        // Brush Color
        let brush = line.id === 1 ? 'stockfish' : 'stockfishAlt';
        const hilite = line.id === 1 ? '#66AA66' : '#66AAAA';

        // --- arrow Width Logic (Thickness) ---
        // Calculate win percentage from the perspective of the player moving
        const activeWinChance = line.winChance;

        const width = 4 + activeWinChance / 10;

        let winChanceText = `${Math.round(activeWinChance)}`;

        if (line.isMate) {
          const mateColour = line.scoreNormalized < 0 ? '-' : '+';
          const absScore = Math.abs(line.scoreRaw);

          winChanceText = turn === 'w' ? `#${mateColour}${absScore}` : `#${mateColour}${absScore}`;
        }

        return {
          orig: line.firstMove.from,
          dest: line.firstMove.to,
          san: line.firstMove.san,
          label: { text: winChanceText, fill: hilite },
          brush: brush,
          modifiers: {
            lineWidth: Math.round(width * 10) / 10,
            hilite: hilite,
          },
        };
      })
      .filter((s) => s !== null) as CustomShape[];
  }

  // --- On and off ---

  toggle(pos: EnginePosition) {
    if (this.enabled) this.turnOff();
    else this.turnOn(pos);
  }

  turnOn(pos: EnginePosition | null) {
    this.enabled = true;
    this.engineError = null;
    untrack(() => this.#session.connect());
    if (pos) this.analyse(pos);
  }

  turnOff() {
    this.enabled = false;
    this.#session.stop();
  }

  /** Pauses the analysis, or goes on with it */
  toggleAnalysis(pos: EnginePosition) {
    if (!this.enabled) return;
    if (!this.paused || this.isThinking) {
      this.paused = true;
      this.#session.stop();
    } else {
      this.paused = false;
      this.turnOn(pos);
    }
  }

  /** Stops what it is thinking about. It stays on. */
  stop() {
    this.#session.stop();
  }

  /** Back to how it was at first, for another card: off, and with nothing known */
  reset() {
    this.turnOff();
    this.#forget();
    this.#livePos = null;
    if (!this.#borrowed) return;
    this.#borrowed = null;
    this.#session.quit();
  }

  destroy() {
    this.reset();
    this.#session.disconnect();
  }

  /** Changes to the engine that is now chosen in the settings */
  switchEngine() {
    this.#forget();
    this.#session.quit();
    if (this.enabled) this.turnOn(this.#livePos);
  }

  /**
   * Runs a job on another engine, then switches back to the user's engine: when the job
   * finishes, is interrupted, or throws. The swap is an override on top of the saved engine
   * setting, so that setting never changes. Note each swap clears stored analysis, so a job
   * must write any results it wants kept onto the moves itself.
   * index: an addon engine index, -1 for the built-in engine, or SAME_AS_ACTIVE_ENGINE.
   */
  async withEngine<T>(index: number, job: () => Promise<T>): Promise<T> {
    const usual = this.activeEngineIndex;
    const wanted = index === SAME_AS_ACTIVE_ENGINE ? usual : this.localEngines[index] ? index : -1;

    // Nothing to swap, or another job already holds the override
    if (wanted === usual || this.#borrowed) return job();

    const borrowed = (this.#borrowed = { index: wanted });
    try {
      this.switchEngine();
      return await job();
    } finally {
      // Another card has switched back already
      if (this.#borrowed === borrowed) {
        this.#borrowed = null;
        this.switchEngine();
      }
    }
  }

  // --- Searches ---

  /** Analyses the position on the board, for as long as the user stays on it */
  analyse(pos: EnginePosition) {
    untrack(() => {
      this.#livePos = pos;
      if (!this.enabled || this.paused) return;

      const wanted = this.#session.wanted;
      // Whoever is waiting for a move comes first, and calls this again when they're done
      if (wanted && !wanted.isLive) return;
      if (wanted?.pos.fen === pos.fen) return;
      // An illegal position can crash the engine
      if (!isLegal(pos)) return this.#session.stop();

      this.#session.run({
        pos,
        isLive: true,
        begin: () => {
          this.#startListening(pos);
          this.#recallAnalysis();
          this.#setPosition(pos);
          this.#session.send(`setoption name MultiPV value ${this.engineMultiPv}`);
          this.#session.send('go infinite'); // with a time limit Lc0 gives no live stats
          return this.analysisThinkingTime;
        },
        onLine: (line) => this.#readLine(line),
        end: () => this.#stopListening(pos),
      });
    });
  }

  /** Has the engine choose a move. Empty when there is none, or the engine was needed elsewhere. */
  async requestMove(pos: EnginePosition, moveTime = this.analysisThinkingTime): Promise<string> {
    const { move } = await this.#think(pos, () => {
      if (this.#boardMode === 'AI') this.#limitStrength();
      this.#setPosition(pos);
      this.#session.send('setoption name MultiPV value 1');
      if (!this.isMCTS) {
        this.#session.send(`go movetime ${moveTime}`);
        return moveTime + OVERTIME;
      }
      this.#session.send('go infinite');
      return moveTime;
    });
    return move;
  }

  /**
   * Runs a search for something that waits for its result.
   * begin: sends the commands, and returns how long it may take (ms)
   */
  #think(pos: EnginePosition, begin: () => number, onLine?: () => void): Promise<SearchResult> {
    if (!isLegal(pos)) return Promise.resolve({ move: '', isInterrupted: true });
    return new Promise((resolve) => {
      const search: Search = {
        pos,
        isLive: false,
        begin: () => {
          this.#startListening(pos);
          return begin();
        },
        onLine: (line) => {
          this.#readLine(line);
          onLine?.();
        },
        end: (result) => {
          this.#stopListening(pos);
          resolve(result);
        },
      };
      untrack(() => this.#session.run(search));
    });
  }

  async adaptiveSearch(
    pos: EnginePosition,
    moveTime: number,
    cpMargin: number,
    noBranch: boolean = false,
  ): Promise<AnalysisScore[]> {
    const tempChess = new Chess(pos.fen);

    let remainingMoves = tempChess
      .moves({ verbose: true })
      .map((m: any) => m.from + m.to + (m.promotion || ''));
    const collectedMoves: AnalysisScore[] = [];

    let targetMate: number | null = null;
    let targetCp: number | null = null;
    const turn = tempChess.turn();

    const idx = noBranch ? remainingMoves.length - 1 : 0;
    while (remainingMoves.length > idx) {
      /** Ends the search early, once it is clear whether the move is good enough */
      const finishWhenClear = () => {
        const bestLine = this.#lineBuffer.get(1);

        if (bestLine) {
          const depth = bestLine.depth;
          const score = bestLine.scoreNormalized;
          const isMate = bestLine.isMate;

          let shouldAbort = false;

          if (depth >= 18) shouldAbort = true;

          if (targetMate !== null && isMate) {
            if (turn === 'w') {
              if (targetMate > 0 && score > 0 && score <= targetMate) shouldAbort = true;
              if (targetMate <= 0 && score <= 0 && score <= targetMate) shouldAbort = true;
            } else {
              if (targetMate < 0 && score < 0 && score >= targetMate) shouldAbort = true;
              if (targetMate >= 0 && score >= 0 && score >= targetMate) shouldAbort = true;
            }
          }

          if (depth >= 14) {
            if (targetMate !== null) {
              if (turn === 'w') {
                if (targetMate > 0) {
                  if (!isMate && score < 200) shouldAbort = true;
                  if (isMate && score > 0 && score > targetMate) shouldAbort = true;
                } else {
                  if (isMate && score <= 0 && score > targetMate) shouldAbort = true;
                }
              } else {
                if (targetMate < 0) {
                  if (!isMate && score > -200) shouldAbort = true;
                  if (isMate && score < 0 && score < targetMate) shouldAbort = true;
                } else {
                  if (isMate && score >= 0 && score < targetMate) shouldAbort = true;
                }
              }
            } else if (targetCp !== null) {
              if (turn === 'w' && !isMate && score < targetCp - (cpMargin + 200))
                shouldAbort = true;
              if (turn === 'b' && !isMate && score > targetCp + (cpMargin + 200))
                shouldAbort = true;

              if (turn === 'w' && isMate && score < 0) shouldAbort = true;
              if (turn === 'b' && isMate && score > 0) shouldAbort = true;
            }
          }

          if (shouldAbort) this.#session.finish();
        }
      };

      const { move: moveFound, isInterrupted } = await this.#think(
        pos,
        () => {
          this.#setPosition(pos);
          this.#session.send('setoption name MultiPV value 1');
          this.#session.send(`go movetime ${moveTime} searchmoves ${remainingMoves.join(' ')}`);
          return moveTime + OVERTIME;
        },
        finishWhenClear,
      );
      if (isInterrupted) return [];

      // Extract result from the raw buffer immediately, avoiding any UI sync delays
      const bestLine = this.#lineBuffer.get(1);

      if (!bestLine) break;

      const score = bestLine.scoreNormalized;
      const isMate = bestLine.isMate;

      // --- 1. INITIALIZE BASELINE ---
      if (targetMate === null && targetCp === null) {
        if (isMate) targetMate = score;
        else targetCp = score;
      }

      // --- 2. EVALUATE & DYNAMICALLY UPDATE BASELINE ---
      let isValid = false;

      if (targetMate !== null) {
        if (turn === 'w') {
          if (targetMate > 0) {
            if (isMate && score > 0) {
              if (score <= targetMate) isValid = true;
              if (score < targetMate) targetMate = score;
            }
          } else {
            if (isMate && score <= 0) {
              if (score <= targetMate) isValid = true;
              if (score < targetMate) targetMate = score;
            }
          }
        } else {
          if (targetMate < 0) {
            if (isMate && score < 0) {
              if (score >= targetMate) isValid = true;
              if (score > targetMate) targetMate = score;
            }
          } else {
            if (isMate && score >= 0) {
              if (score >= targetMate) isValid = true;
              if (score > targetMate) targetMate = score;
            }
          }
        }
      } else if (targetCp !== null) {
        if (turn === 'w') {
          if (isMate && score > 0) {
            isValid = true;
            targetMate = score;
            targetCp = null;
          } else if (!isMate) {
            if (score >= targetCp - cpMargin) isValid = true;
            if (score > targetCp) targetCp = score;
          }
        } else {
          if (isMate && score < 0) {
            isValid = true;
            targetMate = score;
            targetCp = null;
          } else if (!isMate) {
            if (score <= targetCp + cpMargin) isValid = true;
            if (score < targetCp) targetCp = score;
          }
        }
      }

      if (isValid) {
        collectedMoves.push({ uci: moveFound, score, isMate });
        remainingMoves = remainingMoves.filter((m) => m !== moveFound);
      } else {
        break;
      }
    }

    // --- CLEANUP POLLUTED CACHE ---
    // Remove the evaluation for this FEN since the final iteration
    // left it with the score of the worst checked move.
    this.engineAnalysis.delete(pos.fen);

    // --- 3. POST-PROCESS FILTERING ---

    const finalMoves = collectedMoves.filter((m) => {
      const score = m.score;
      const isMate = m.isMate;

      if (targetMate !== null) {
        if (turn === 'w') {
          if (targetMate > 0) return isMate && score > 0 && score <= targetMate;
          return isMate && score <= 0 && score <= targetMate;
        } else {
          if (targetMate < 0) return isMate && score < 0 && score >= targetMate;
          return isMate && score >= 0 && score >= targetMate;
        }
      } else if (targetCp !== null) {
        if (turn === 'w') return !isMate && score >= targetCp - cpMargin;
        else return !isMate && score <= targetCp + cpMargin;
      }
      return false;
    });

    return finalMoves;
  }

  // --- Talking to the engine ---

  /** Options for an engine that has just started. It may have been set up for another card. */
  #engineOptions(): string[] {
    // A game against it would leave its strength limited
    if (!this.#session.isNative) return ['setoption name UCI_LimitStrength value false'];

    const options: string[] = [];
    const custom: Record<string, { value?: unknown }> =
      this.localEngines[this.activeEngineIndex]?.custom_options ?? {};
    for (const [name, { value }] of Object.entries(custom)) {
      if (value !== undefined && value !== '')
        options.push(`setoption name ${name} value ${value}`);
    }
    if (this.isMCTS) {
      options.push('setoption name VerboseMoveStats value true');
      options.push('setoption name LogLiveStats value true');
      options.push('setoption name Temperature value 0');
    }
    return options;
  }

  /** Has it play at the strength chosen for games against it */
  #limitStrength() {
    // What Stockfish's UCI_Elo accepts
    const MIN_ELO = 1320;
    const MAX_ELO = 3190;
    const elo = Math.min(Math.max(this.#config.aiElo, MIN_ELO), MAX_ELO);

    if (this.isMCTS) {
      const MAX_TEMPERATURE = 2;
      const temperature = MAX_TEMPERATURE * (1 - (elo - MIN_ELO) / (MAX_ELO - MIN_ELO));
      this.#session.send(`setoption name Temperature value ${temperature}`);
    } else {
      this.#session.send('setoption name UCI_LimitStrength value true');
      this.#session.send(`setoption name UCI_Elo value ${elo}`);
    }
  }

  // --- Listening to the engine ---

  #startListening(pos: EnginePosition) {
    this.#currentPos = pos;
    this.#currentFenLegalMoves = new Chess(pos.fen).moves().length || 1;
    this.#lineBuffer.clear();
    this.#mctsNodeBuffer.clear();
    this.#currentNps = 0;
    this.#totalNodes = 0;
    this.#lastUpdate = 0; // the first lines go on screen at once
  }

  /** Starts from what is known about the position, so the lines don't go back to shallow ones */
  #recallAnalysis() {
    const known = this.engineAnalysis.get(this.#currentFen);
    if (!known) return;
    for (const line of known.lines) {
      this.#lineBuffer.set(line.id, { ...line });
      if (this.isMCTS && line.firstMove) {
        const uci = line.firstMove.from + line.firstMove.to;
        this.#mctsNodeBuffer.set(uci, { nodes: line.nodes, policy: line.policy || 0 });
      }
    }
    this.#totalNodes = known.totalNodes ?? 0;
  }

  /** The search is over: what it found goes on screen. Nothing to do if it never began. */
  #stopListening(pos: EnginePosition) {
    if (this.#currentPos !== pos) return;
    this.#flushBuffer();
    this.#currentPos = null;
  }

  /** Drops all that is known, and whatever the running search still comes up with */
  #forget() {
    clearTimeout(this.#updateTimeout);
    this.#updateTimeout = undefined;
    this.#currentPos = null;
    this.#session.abandon();
    this.engineAnalysis.clear();
    this.engineError = null;
  }

  #readLine(msg: string) {
    // Verbose output for mcts
    if (msg.startsWith('info string')) {
      // 1. Catch the Global Root Node count (Always the last line of the dump)
      const rootMatch = msg.match(/^info string node\s+\(\s*\d+\s*\)\s*N:\s*(\d+)/);
      if (rootMatch) {
        this.#totalNodes = parseInt(rootMatch[1], 10);
        this.#scheduleUpdate(); // Trigger UI update NOW, the batch is complete
        return;
      }

      // 2. Catch Individual Move Stats
      const moveMatch = msg.match(
        /^info string\s+([a-h][1-8][a-h][1-8][qrbn]?)\s+\(\s*\d+\s*\)\s*N:\s*(\d+).*?\(P:\s*([\d.]+)%\)/,
      );
      if (moveMatch) {
        const moveUci = moveMatch[1];
        const nodes = parseInt(moveMatch[2], 10);
        const policy = parseFloat(moveMatch[3]);

        this.#mctsNodeBuffer.set(moveUci, { nodes, policy });
        // Intentionally NOT calling #scheduleUpdate here to avoid race conditions
      }
      return;
    }
    if (msg.startsWith('info') && msg.includes('pv')) {
      // Parse immediately into the buffer (cheap)
      this.#parseInfoToBuffer(msg);

      // Schedule the reactive UI update (expensive)
      this.#scheduleUpdate();
    }
  }

  #setPosition(pos: EnginePosition) {
    if (pos.uciMoves.includes(NULL_UCI)) {
      // Engines refuse a null move, and would stop at the position before it
      this.#session.send(`position fen ${pos.fen}`);
      return;
    }
    const isDefault = pos.startFen === DEFAULT_POSITION;
    const moveStr = pos.uciMoves ? ` moves ${pos.uciMoves}` : '';

    if (isDefault) {
      this.#session.send(`position startpos${moveStr}`);
    } else {
      this.#session.send(`position fen ${pos.startFen}${moveStr}`);
    }
  }

  #parseInfoToBuffer(msg: string) {
    try {
      const parts = msg.split(' ');

      // Identify MultiPV Line
      let multipvIndex = 1;
      const mpvIdx = parts.indexOf('multipv');
      if (mpvIdx > -1 && parts[mpvIdx + 1]) {
        multipvIndex = parseInt(parts[mpvIdx + 1], 10);
      }

      // --- Parse Score ---

      let scoreRaw = 0; // UCI returns mate as +/- score from turn POV
      let isMate = false;
      let winChance = 50; //

      const turn = this.#currentFen.split(' ')[1]; // 'w' or 'b'
      const mateIdx = parts.indexOf('mate');
      const cpIdx = parts.indexOf('cp');

      let depth = 0;
      const depthIdx = parts.indexOf('depth');

      if (depthIdx > -1 && parts[depthIdx + 1]) {
        depth = parseInt(parts[depthIdx + 1], 10);
      }

      if (mateIdx > -1 && parts[mateIdx + 1]) {
        isMate = true;
        scoreRaw = parseInt(parts[mateIdx + 1], 10);
        // UCI returns mate as +/- index from turn POV.
        // So positive integer is 100% win chance and negative is 0.
        const sideToMoveWins = scoreRaw > 0;
        winChance = sideToMoveWins ? 100 : 0;
      } else if (cpIdx > -1 && parts[cpIdx + 1]) {
        scoreRaw = parseInt(parts[cpIdx + 1], 10);
        winChance = cpWinChance(scoreRaw);
      }

      // We normalise to white POV
      const scoreNormalized = turn === 'w' ? scoreRaw : -scoreRaw;

      // Parse PV (Moves)
      const pvIdx = parts.indexOf('pv');
      let pvRaw = '';

      if (pvIdx > -1) {
        const rawMoves = parts.slice(pvIdx + 1);
        pvRaw = rawMoves.join(' ');
      }

      const npsIdx = parts.indexOf('nps');
      if (npsIdx > -1 && parts[npsIdx + 1]) {
        this.#currentNps = parseInt(parts[npsIdx + 1], 10);
      }

      // Parse nodes for the current line
      let nodes = 0;
      const nodesIdx = parts.indexOf('nodes');
      if (nodesIdx > -1 && parts[nodesIdx + 1]) {
        nodes = parseInt(parts[nodesIdx + 1], 10);
      }

      // Update Analysis Line
      const newLine: AnalysisLine = {
        id: multipvIndex,
        scoreRaw,
        scoreNormalized,
        isMate,
        winChance,
        pvRaw,
        pvSan: '', // Defer parsing
        firstMove: null, // Defer parsing
        nodes,
        depth,
      };

      // STORE IN BUFFER instead of state
      this.#lineBuffer.set(multipvIndex, newLine);
    } catch (err) {
      // Silence parsing errors (e.g. from race conditions)
      // console.warn('Engine parse error:', err);
    }
  }

  #flushBuffer() {
    // clear buffer for Immediate UI update
    // Convert Map values to array and sort by ID
    let lines = Array.from(this.#lineBuffer.values()).sort((a, b) => a.id - b.id);

    // --- FILTERING LOGIC ---
    if (this.isMCTS) {
      for (const line of lines) {
        if (line.pvRaw) {
          const rootMoveUci = line.pvRaw.split(' ')[0];
          if (this.#mctsNodeBuffer.has(rootMoveUci)) {
            const stats = this.#mctsNodeBuffer.get(rootMoveUci)!;
            line.nodes = stats.nodes;
            line.policy = stats.policy;
          }
        }
      }
    } else {
      // Standard Stockfish behavior: slice to user's requested amount
      lines = lines.slice(0, this.engineMultiPv);
    }
    // -----------------------
    // --- Perform expensive SAN conversion only on flushed lines ---

    const tempChess = new Chess(); // Instantiated OUTSIDE the loop

    for (const line of lines) {
      if (!line.pvRaw || line.pvSan) continue; // Skip if empty or already parsed
      const sanMoves: string[] = [];
      // Reset the board state for each line instead of allocating new memory
      const rawMoves = line.pvRaw.split(' ');
      let firstMoveData = null;
      tempChess.load(this.#currentFen);

      for (const uci of rawMoves) {
        if (uci.length < 4) break;
        const from = uci.substring(0, 2) as Square;
        const to = uci.substring(2, 4) as Square;
        const promotion = uci.length > 4 ? uci.substring(4, 5) : undefined;
        try {
          const m = tempChess.move({ from, to, promotion });
          if (m) {
            sanMoves.push(m.san);
            if (!firstMoveData) {
              firstMoveData = { from, to, san: m.san };
            }
          }
        } catch (err) {
          break;
        }
      }
      line.pvSan = sanMoves.join(' ');
      line.firstMove = firstMoveData;
    }
    // ------------------------------------------------------------------
    this.engineAnalysis.set(this.#currentFen, {
      lines: [...lines],
      nps: this.#currentNps,
      totalNodes: this.#totalNodes,
    });

    // Mark the time and clear the timeout handle
    this.#lastUpdate = performance.now();
    clearTimeout(this.#updateTimeout);
    this.#updateTimeout = undefined;
  }

  #scheduleUpdate() {
    // If an update is already queued, we just wait for it to fire.
    if (this.#updateTimeout) return;
    // The engine can't give more lines than there are legal moves (often 1 in a forced mate)
    const targetLines = Math.min(this.engineMultiPv, this.#currentFenLegalMoves);

    // Wait for all expected lines before pushing first update
    const engineAnalysis = this.getCachedAnalysis(this.#currentFen);
    if (!engineAnalysis?.lines.length && this.#lineBuffer.size < targetLines) {
      return;
    }

    // Often enough to follow, but not so often that the page freezes
    const wait = this.#lastUpdate + UPDATE_INTERVAL - performance.now();
    if (wait <= 0) this.#flushBuffer();
    else this.#updateTimeout = window.setTimeout(() => this.#flushBuffer(), wait);
  }
}

/** Whether the engine can be given a position */
const isLegal = (pos: EnginePosition) =>
  isEnginePosition(pos.startFen) && isEnginePosition(pos.fen);
