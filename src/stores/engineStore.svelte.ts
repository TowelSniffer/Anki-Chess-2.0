import { winChance as cpWinChance } from '$features/pgn/evalText';
import { NULL_UCI } from '$features/pgn/augmentPgn';
import type { CustomShape } from '$Types/ChessStructs';
import type { UserConfigOpts } from '$Types/UserConfig';
import type { BoardModes } from '$Types/ChessStructs';
import { SvelteMap } from 'svelte/reactivity';
import { Chess, DEFAULT_POSITION, type Square } from 'chess.js';
import { isEnginePosition } from '$features/chessJs/positions';
import { setTrackedTimeout } from '$utils/toolkit/whiteElephantDraw';
import pkg from '../../package.json';

const sfVersion = pkg.dependencies.stockfish.replace(/[^0-9.]/g, '');
const stockfishLiteSingleUrl = `/_chessRs-stockfish-${sfVersion}-lite-single.js`;
const stockfishAsmUrl = `/_chessRs-stockfish-${sfVersion}-asm.js`;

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

/** A promise together with its settle functions (shape returned by Promise.withResolvers) */
interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject?: (reason?: unknown) => void;
}

export interface EnginePosition {
  fen: string;
  startFen: string;
  uciMoves: string;
}

/** batchEngineIndex value meaning "whichever engine is active" */
export const SAME_AS_ACTIVE_ENGINE = -2;

export class EngineStore {
  /*
   * ENGINE STATE
   */

  // --- State variables ---
  enabled = $state(false);
  paused = $state(false);

  engineAnalysis = $state(new SvelteMap<string, EngineAnalysis>());

  engineError = $state<string | null>(null);
  activeEngineType = $state<string>('Loading Engine...');

  // --- Non-reactive variables ---

  isThinking = false;

  // --- Internal State ---

  #engineName = $state<string>(`Stockfish.js ${sfVersion.split('.')[0]}`);
  #currentNps = 0;
  #totalNodes = 0;
  #crashCount = 0;
  #getConfig: () => UserConfigOpts;
  #getBoardMode: () => BoardModes;
  #currentFenLegalMoves = $state(1);
  #useNative = $state(false); // For loadingPromise native UCI engines
  // Engine borrowed for a batch job (see withEngine); the saved setting is left untouched
  #engineOverride: number | null = null;
  #currentPos: EnginePosition | null = null; // The pos currently being processed
  #pendingPos: EnginePosition | null = null; // new request

  #lineBuffer = new Map<number, AnalysisLine>(); // Buffer for incoming lines
  #mctsNodeBuffer = new Map<string, { nodes: number; policy: number }>();
  #updateTimeout: number | null = null; // UI timeout reference
  #analysisTimeout: number | null = null; // UI timeout reference
  #lastInfoUpdate = 0; // Last UI update performance reference

  // Track if the engine is busy and provide a way to wait for it
  #idlePromise: Promise<void> = Promise.resolve();
  #idleResolver: (() => void) | null = null;
  // Tracks if requestMove has been called but hasn't finished
  loadingPromise = $state<Deferred<void> | null>(null);
  #bestMovePromise: Deferred<string> | null = null;

  constructor(getConfig: () => UserConfigOpts, getBoardMode: () => BoardModes) {
    this.stop();
    this.#getConfig = getConfig;
    this.#getBoardMode = getBoardMode;

    // $effect(() => {
    //   $inspect(this.engineAnalysis)
    // });
  }

  /*
   * Getters
   */

  // --- User Config ---
  get #config() {
    return this.#getConfig();
  }

  get #addonConfig() {
    return (window as any).__ADDON_CONFIG_STATE__ || {};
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
    const configInx = this.#engineOverride ?? this.#config.addonEngineIndex;
    if (configInx !== null && configInx >= 0) {
      const engines = this.#addonConfig.engines ?? [];
      const isAddonEngine = engines[configInx];
      if (!isAddonEngine) return -1;

      return configInx;
    }

    return configInx ?? -1;
  }

  get getEngineName() {
    return this.loadingPromise ? 'Loading Engine...' : this.#engineName;
  }

  get localEngines(): any[] {
    return (window as any).__ADDON_CONFIG_STATE__?.engines ?? [];
  }

  get isMCTS() {
    if (!this.#useNative) return false;
    const engines = this.#addonConfig.engines ?? [];
    const activeEngine = engines[this.activeEngineIndex];
    if (!activeEngine) return false;
    return !!activeEngine.is_mcts;
  }

  get #aiElo() {
    return this.#config.aiElo;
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

  // Method to request an engine swap
  // (the new index is already written to userConfig; activeEngineIndex reads it from there)
  async setEngineIndex(_index: number) {
    const savedPos = this.#currentPos;
    const mode = this.#boardMode;

    await this.stopAndClear();
    // Explicitly kill the native engine if switching
    if (typeof pycmd !== 'undefined') {
      pycmd('chessRs:uci:STOP');
    }
    // Reboot the worker/native engine with the new index
    // Unless the card was flipped or changed while the old engine was stopping: that turns the
    // engine off, and it must stay off on a puzzle
    if (this.enabled && savedPos && this.#boardMode === mode) {
      await this.#initWorker(savedPos);
    }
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
    const engines = this.#addonConfig.engines ?? [];
    const wanted = index === SAME_AS_ACTIVE_ENGINE ? usual : index >= 0 && engines[index] ? index : -1;

    // Nothing to swap, or another job already holds the override
    if (wanted === usual || this.#engineOverride !== null) return job();

    this.#engineOverride = wanted;
    try {
      await this.setEngineIndex(wanted);
      return await job();
    } finally {
      this.#engineOverride = null;
      await this.setEngineIndex(usual);
    }
  }

  async analyse(pos: EnginePosition) {
    // An illegal position can crash the engine. Only stop what it was doing, without waiting:
    // the next position may already be queued by then.
    if (!isEnginePosition(pos.startFen) || !isEnginePosition(pos.fen)) {
      this.#pendingPos = null;
      if (this.isThinking) this.#sendUci('stop');
      return;
    }

    // If we are already thinking about this exact FEN, do nothing
    const isExisitingAnalysis =
      this.isThinking && this.#currentPos?.fen === pos.fen && !this.#pendingPos;
    if (this.paused || !this.enabled || isExisitingAnalysis) return;

    // We que pending before engine checks in case engine is loading
    this.#pendingPos = pos;

    // Check if neither engine type is available
    const noEngineAvailable = !(window as any).__CHESS_WORKER__ && !this.#useNative;
    if (noEngineAvailable || this.loadingPromise || this.#bestMovePromise) return;

    await this.#stopAndWait();
    // Check if pending position changed while waiting
    if (this.#pendingPos?.fen !== pos.fen || this.#bestMovePromise) return;

    this.#processPending();
  }

  async requestMove(
    pos: EnginePosition,
    moveTime: number = this.analysisThinkingTime,
  ): Promise<string> {
    if (!isEnginePosition(pos.startFen) || !isEnginePosition(pos.fen)) return '';
    await this.stop(); // Ensure previous analysis is dead BEFORE creating new promises

    const { promise, resolve } = Promise.withResolvers<string>();

    // Tell the promise to self-nullify
    promise.finally(() => {
      this.#bestMovePromise = null;
    });

    this.#bestMovePromise = { promise, resolve };

    const noEngineAvailable = !(window as any).__CHESS_WORKER__ && !this.#useNative;

    if (noEngineAvailable || this.loadingPromise) {
      await this.#initWorker(pos);
    }

    this.#performAiSearch(pos, moveTime);

    return promise;
  }

  toggle(pos: EnginePosition) {
    if (this.enabled) {
      this.enabled = false;
      this.stop();
      return;
    }
    this.enabled = true;
    this.#initWorker(pos);
  }

  async toggleAnalysis(pos: EnginePosition) {
    if (!this.enabled) return;

    if (this.isThinking || !this.paused) {
      await this.stop();
      this.paused = true;
      return;
    }
    this.paused = false;
    this.#initWorker(pos);
  }

  /** Resolves once the engine is ready */
  async aiInit(pos: EnginePosition) {
    if (!this.enabled) this.enabled = true;
    if (this.isThinking) {
      await this.stop();
    }
    this.#currentPos = pos;
    await this.#delay(100);
    await this.#initWorker(pos);
  }

  async adaptiveSearch(
    pos: EnginePosition,
    moveTime: number,
    cpMargin: number,
    noBranch: boolean = false,
  ): Promise<AnalysisScore[]> {
    await this.stop();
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
      let pollInterval: number | undefined;
      let stopSent = false;

      this.#bestMovePromise?.resolve('');
      const searchDeferred = Promise.withResolvers<string>();
      // Tell the promise to self-nullify
      searchDeferred.promise.finally(() => {
        this.#bestMovePromise = null;
      });
      this.#bestMovePromise = searchDeferred;

      {

        this.#currentPos = pos;
        this.#pendingPos = null;
        this.#lineBuffer.clear();
        this.#mctsNodeBuffer.clear();
        this.#currentNps = 0;
        this.#totalNodes = 0;

        this.isThinking = true;
        this.#lockEngine();

        this.#setPositionCommand(pos);
        this.#sendUci(`setoption name MultiPV value 1`);
        // Let Stockfish handle the hard timeout natively
        this.#sendUci(`go movetime ${moveTime} searchmoves ${remainingMoves.join(' ')}`);

        // --- ADAPTIVE CUTOFF POLLING ---
        pollInterval = window.setInterval(() => {
          if (stopSent) return;

          const bestLine = this.#lineBuffer.get(1);

          if (bestLine && this.isThinking) {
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

            // --- DISPATCH EARLY STOP ---
            if (shouldAbort) {
              stopSent = true;
              clearInterval(pollInterval);
              this.#sendUci('stop');
            }
          }
        }, 10);
      }
      const moveFound = await searchDeferred.promise;
      if (pollInterval) clearInterval(pollInterval); // Cleanup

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

  async stop() {
    await this.#stopAndWait();
    this.#pendingPos = null;
    this.isThinking = false;
  }

  async stopAndClear() {
    await this.#stopAndWait();
    this.loadingPromise?.resolve();
    this.engineError = null;
    this.#pendingPos = null;
    this.engineAnalysis.clear();
    this.#totalNodes = 0;
    this.#crashCount = 0;
    this.#currentNps = 0;

    // Clear the map
    this.#lineBuffer.clear();
    this.#mctsNodeBuffer.clear();

    // Clear the timeout to prevent memory leaks across cards
    if (this.#updateTimeout) {
      clearTimeout(this.#updateTimeout);
      this.#updateTimeout = null;
    }

    this.#bestMovePromise?.resolve('');

    if (this.isThinking) {
      this.#sendUci('stop');
    } else {
      this.#unlockEngine();
      this.isThinking = false;
    }
  }

  destroy() {
    this.stopAndClear();
    if (this.#updateTimeout) clearTimeout(this.#updateTimeout);

    if (this.#useNative) {
      delete (window as any).receiveUciMessage;
    } else {
      const sharedWorker = (window as any).__CHESS_WORKER__;
      if (sharedWorker) {
        // Disconnect the old Svelte instance so it stops receiving reactivity updates
        sharedWorker.onmessage = null;
        sharedWorker.onerror = null;
      }
    }
  }

  // --- Private ---

  #lockEngine() {
    this.#idlePromise = new Promise((resolve) => {
      this.#idleResolver = resolve;
    });
  }

  #unlockEngine() {
    if (this.#idleResolver) {
      this.#idleResolver();
      this.#idleResolver = null;
    }
  }

  async #stopAndWait() {
    if (this.isThinking) {
      this.#sendUci('stop');
      await this.#idlePromise; // Wait until _parseBestMove unlocks it
    }
  }

  #performAiSearch(
    pos: EnginePosition,
    moveTime: number = this.analysisThinkingTime,
    elo: number = this.#aiElo,
  ) {
    /**
     * Keep elo value within default stockfish UCI_Elo min/max values
     * min 1320; max 3190
     */

    const MIN_ELO = 1320;
    const MAX_ELO = 3190;
    const MIN_TEMP = 0.0;
    const MAX_TEMP = 2.0;

    const clamp = (val: number, min: number, max: number) => Math.min(Math.max(val, min), max);
    const clampedElo = clamp(elo, MIN_ELO, MAX_ELO);

    // Trick the buffer into accepting info lines for this position
    this.#currentPos = pos;
    this.#pendingPos = null; // Clear queue

    this.#lineBuffer.clear();
    this.#mctsNodeBuffer.clear();
    this.#currentNps = 0;
    this.#totalNodes = 0;

    this.#lastInfoUpdate = 0; // immediate ui update

    this.#scheduleUpdate();

    this.isThinking = true;
    this.#lockEngine();

    // Configure Engine for "Human" play.
    this.#sendUci(`setoption name MultiPV value 1`);

    if (this.#boardMode === 'AI') {
      if (!this.isMCTS) {
        this.#sendUci(`setoption name UCI_LimitStrength value true`);
        this.#sendUci(`setoption name UCI_Elo value ${clampedElo}`);
      } else {
        const percentage = (clampedElo - MIN_ELO) / (MAX_ELO - MIN_ELO);
        const temperature = MAX_TEMP - percentage * (MAX_TEMP - MIN_TEMP);
        this.#sendUci(`setoption name Temperature value ${temperature}`);
      }
    }

    // Start Search
    this.#setPositionCommand(pos);
    this.#sendUci(`setoption name MultiPV value 1`);

    if (this.isMCTS) {
      this.#sendUci('go infinite');
      if (this.#analysisTimeout) clearTimeout(this.#analysisTimeout);
      this.#analysisTimeout = setTrackedTimeout(() => {
        if (this.isThinking) this.#sendUci('stop');
      }, moveTime);
    } else {
      this.#sendUci(`go movetime ${moveTime}`);
    }
  }

  #processPending() {
    if (!this.#pendingPos) return;

    const pos = this.#pendingPos;
    this.#pendingPos = null; // Clear queue
    this.#currentPos = pos;

    const tempChess = new Chess(this.#currentFen);
    this.#currentFenLegalMoves = tempChess.moves().length || 1;

    // Reset everything first
    this.#lineBuffer.clear();
    this.#mctsNodeBuffer.clear();
    this.#currentNps = 0;
    this.#totalNodes = 0;

    // Pre-load the buffers if cache exists
    const cached = this.engineAnalysis.get(this.#currentFen);
    if (cached) {

      // Seed the buffers with the mature cached lines
      for (const line of cached.lines) {
        this.#lineBuffer.set(line.id, { ...line });

        if (this.isMCTS && line.firstMove) {
          const uci = line.firstMove.from + line.firstMove.to;
          this.#mctsNodeBuffer.set(uci, { nodes: line.nodes, policy: line.policy || 0 });
        }
      }
      this.#totalNodes = cached.totalNodes ?? 0;
    }
    this.#lastInfoUpdate = 0; // immediate ui update
    this.isThinking = true;
    this.#lockEngine();

    // Send commands
    this.#setPositionCommand(pos);
    this.#sendUci(`setoption name MultiPV value ${this.engineMultiPv}`);
    this.#sendUci(`go infinite`); // go movetime wont work for live stats with mcts

    // Manage the time limit on the Svelte side
    if (this.#analysisTimeout) clearTimeout(this.#analysisTimeout);
    this.#analysisTimeout = setTrackedTimeout(() => {
      if (this.isThinking) {
        this.#sendUci('stop');
      }
    }, this.analysisThinkingTime);
  }

  #delay(ms: number) {
    return new Promise<void>((resolve) => setTrackedTimeout(resolve, ms));
  }

  async #spawnBestWorker(): Promise<Worker> {
    return new Promise((resolve) => {
      this.activeEngineType = 'WASM-Lite';
      const testWorker = new Worker(stockfishLiteSingleUrl);
      let isResolved = false;

      // Catch the asynchronous CSP 'fetch' error
      testWorker.onerror = () => {
        if (isResolved) return;
        isResolved = true;

        console.groupCollapsed('AnkiChess: Expected Engine Fallback (Click to expand)');
        console.warn('The CSP "refused to connect" error above is normal on newer Anki versions.');
        console.info(
          'Anki blocks WebAssembly compilation. Gracefully falling back to the ASM engine.',
        );
        console.groupEnd();

        testWorker.terminate();
        this.activeEngineType = 'ASM';
        resolve(new Worker(stockfishAsmUrl));
      };

      // If the worker responds, it bypassed the CSP successfully (e.g., AnkiDroid)
      testWorker.onmessage = () => {
        if (isResolved) return;
        isResolved = true;
        // Resolve the successful WASM worker.
        // (The caller will overwrite onmessage to handle the main logic)
        resolve(testWorker);
      };

      // Ping the worker to force a response or a crash
      testWorker.postMessage('uci');
    });
  }

  async #initWorker(pos: EnginePosition): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();

    promise.finally(() => {
      this.loadingPromise = null;
      this.analyse(this.#pendingPos ?? pos);
    });

    this.loadingPromise = { promise, resolve, reject };

    const idx = this.activeEngineIndex;
    const addonReady = (window as any).__ANKI_DECKS__ || (window as any).ANKI_CHESS_NATIVE_READY;
    this.#useNative =
      typeof pycmd !== 'undefined' && addonReady && idx >= 0;

    // Determine backend
    if (this.#useNative) {
      this.activeEngineType = 'Native';

      // Bind global receiver for Python
      if (typeof window !== 'undefined') {
        (window as any).receiveUciMessage = (msg: string) => {
          if (/^error/i.test(msg)) {
            this.#handleEngineCrash(msg);
            return;
          }

          // Catch Engine ID
          if (msg.startsWith('id name')) {
            this.#engineName = msg.replace('id name ', '').split('+')[0];
          } else {
            // Pass standard analysis/bestmove lines to the main handler
            this.#handleEngineMessage(msg);
          }
        };
      }

      // Boot the engine passing the requested index
      this.#sendUci(`START:${idx}`);
      this.#sendUci('stop'); // see below: the add-on's engine even outlives the page
      this.#sendUci('uci');
    } else {
      // --- Web Worker Boot & Reconnection ---
      try {
        let worker = (window as any).__CHESS_WORKER__;

        // Spawn if it doesn't exist
        if (!worker) {
          worker = await this.#spawnBestWorker();
          (window as any).__CHESS_WORKER__ = worker;
          (window as any).__CHESS_ENGINE_TYPE__ = this.activeEngineType;
        } else {
          // Or claim the existing one
          this.#engineName = `Stockfish.js ${sfVersion.split('.')[0]}`;
          this.activeEngineType = (window as any).__CHESS_ENGINE_TYPE__ || 'ASM';
        }

        // Attach the CURRENT Svelte instance's handlers
        worker.onerror = (err: any) => {
          console.error('Stockfish Worker Crashed:', err);
          const msg = err?.message ?? '';
          this.#handleEngineCrash(msg);
          this.loadingPromise?.reject?.(new Error('Worker failed'));
        };

        worker.onmessage = (e: MessageEvent) => {
          const msg = e.data;
          if (/^error/i.test(msg) || msg.includes('unreachable')) {
            this.#handleEngineCrash(msg);
          } else {
            this.#handleEngineMessage(msg);
          }
          // State Machine: Ping it to verify it's alive and ready
        };

        // The engine outlives the card, and may still be thinking about a position from a page
        // Anki wiped. It would hold up the next search, and its lines would pass for ours.
        this.#sendUci('stop');
        // Ping the worker to trigger the uciok -> readyok chain
        this.#sendUci('uci');
      } catch (e) {
        reject(e);
      }
    }
    return promise;
  }

  #sendUci(cmd: string) {
    if (this.#useNative && typeof pycmd !== 'undefined') {
      pycmd(`chessRs:uci:${cmd}`);
    } else {
      const sharedWorker = (window as any).__CHESS_WORKER__;
      if (sharedWorker) {
        sharedWorker.postMessage(cmd);
      }
    }
  }

  #handleEngineCrash(msg: string) {
    const sharedWorker = (window as any).__CHESS_WORKER__;
    if (sharedWorker) {
      sharedWorker.terminate();
      delete (window as any).__CHESS_WORKER__;
      delete (window as any).__CHESS_ENGINE_TYPE__;
    }

    // Reset internal flags so the store knows it's no longer running
    this.isThinking = false;
    this.#unlockEngine(); // Release any promises waiting on _idlePromise

    // If an AI move was pending, reject it or handle it
    this.#bestMovePromise?.resolve('');

    // Update UI state
    this.activeEngineType = 'Failed';

    // Automatically try to restart if the engine was supposed to be enabled
    if (this.enabled && this.#currentPos) {
      if (this.#crashCount < 2) {
        this.engineError = msg;
        this.#crashCount++;
        console.warn(`Attempting to restart engine after crash (Attempt ${this.#crashCount})...`);
        this.analyse(this.#currentPos);
      } else {
        console.error('Engine crashed repeatedly. Auto-restart aborted.');
        this.loadingPromise?.resolve();
        // Ensure a fallback error message exists if it wasn't caught by the regex
        if (!this.engineError) {
          this.engineError = 'Engine crashed repeatedly and failed to recover.';
        }
      }
    } else {
      this.loadingPromise?.resolve();
    }
  }

  #handleEngineMessage(msg: string) {
    if (msg === 'uciok') {
      this.#crashCount = 0;

      if (this.#useNative) {
        let combinedCmds: string[] = [];
        const activeEngine = this.#addonConfig.engines?.[this.activeEngineIndex];

        if (activeEngine?.custom_options) {
          const customOptions = activeEngine.custom_options as Record<string, { value?: unknown }>;
          for (const [optName, optData] of Object.entries(customOptions)) {
            if (optData.value !== undefined && optData.value !== '') {
              combinedCmds.push(`setoption name ${optName} value ${optData.value}`);
            }
          }
        }

        if (this.isMCTS) {
          combinedCmds.push(`setoption name VerboseMoveStats value true`);
          combinedCmds.push(`setoption name LogLiveStats value true`);
          combinedCmds.push(`setoption name Temperature value 0`);
        }

        combinedCmds.push('isready');

        // Send as a single payload to bypass Anki bridge drops
        this.#sendUci(combinedCmds.join('\n'));
      } else {
        // The worker outlives the card: a game against it would leave its strength limited
        this.#sendUci('setoption name UCI_LimitStrength value false');
        this.#sendUci('isready');
      }
      return;
    }

    if (msg === 'readyok') {
      if (this.loadingPromise) {
        this.loadingPromise?.resolve();
      }
      return;
    }

    // Not ours: the end of a search some earlier card started (see #initWorker)
    if (!this.isThinking) return;

    // ALWAYS process bestmove to unlock the engine's idle promises
    if (msg.startsWith('bestmove')) {
      this.#parseBestMove(msg);
      return;
    }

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
      // Only block 'info' if we are explicitly waiting for a 'bestmove'
      if (this.#pendingPos) return;

      // Parse immediately into the buffer (cheap)
      this.#parseInfoToBuffer(msg);

      // Schedule the reactive UI update (expensive)
      this.#scheduleUpdate();
    }
  }

  #setPositionCommand(pos: EnginePosition) {
    if (pos.uciMoves.includes(NULL_UCI)) {
      // Engines refuse a null move, and would stop at the position before it
      this.#sendUci(`position fen ${pos.fen}`);
      return;
    }
    const isDefault = pos.startFen === DEFAULT_POSITION;
    const moveStr = pos.uciMoves ? ` moves ${pos.uciMoves}` : '';

    if (isDefault) {
      this.#sendUci(`position startpos${moveStr}`);
    } else {
      this.#sendUci(`position fen ${pos.startFen}${moveStr}`);
    }
  }

  #parseInfoToBuffer(msg: string) {
    // Final safety check: Does this message belong to the FEN
    // the UI is actually displaying right now?
    if (!this.#currentPos || this.#pendingPos) return;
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
    this.#lastInfoUpdate = performance.now();
    if (this.#updateTimeout) {
      clearTimeout(this.#updateTimeout);
      this.#updateTimeout = null;
    }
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

    const now = performance.now();
    const timeSinceLast = now - this.#lastInfoUpdate;
    const throttleDelay = 500; // ms

    if (timeSinceLast > throttleDelay) {
      // --- LEADING EDGE: Update Immediately ---
      // If it's been a while since the last update (or it's the first one),
      this.#flushBuffer();
    } else {
      // --- TRAILING EDGE: Schedule for later ---
      // If we updated recently, wait for the remainder of the cooldown
      // to prevent UI freezing.
      const waitTime = throttleDelay - timeSinceLast;

      this.#updateTimeout = setTrackedTimeout(() => {
        if (!this.enabled) return;
        this.#flushBuffer();
      }, waitTime);
    }
  }

  #parseBestMove(msg: string) {
    this.#flushBuffer();
    this.isThinking = false;
    this.#unlockEngine();
    if (this.#analysisTimeout) clearTimeout(this.#analysisTimeout);
    // Intercept for AI Move
    if (this.#bestMovePromise) {
      const parts = msg.split(' ');
      const bestMoveUci = parts[1];
      this.#bestMovePromise.resolve(bestMoveUci);
    }
  }
}
