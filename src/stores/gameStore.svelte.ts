import type { Color as CgColor, Key } from '@lichess-org/chessground/types';
import type { Api } from '@lichess-org/chessground/api';
import type { DragCurrent } from '@lichess-org/chessground/drag';
import type { Square, Move, Color } from 'chess.js';
import type {
  CustomPgnGame,
  CustomPgnMove,
  CustomShape,
  DrawTypes,
  PgnPath,
  BoardModes,
  PuzzleScored,
} from '$Types/ChessStructs';

import type { EngineStore, AnalysisScore, EnginePosition } from './engineStore.svelte';
import type { TimerStore } from '$stores/timerStore.svelte';
import type { UserConfigOpts } from '$Types/UserConfig';
import { parseMultiPgn, derivePlaylistMeta, joinPlaylistPgn, pgnHasMoves, readClozeMap, isEngineChapter, ENGINE_CARD_TAG, FLASHCARD_SECTION, type PlaylistItem } from '$features/pgn/pgnMulti';

import { DEFAULT_POSITION } from 'chess.js';
import { Chessground } from '@lichess-org/chessground';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

import { mirrorPGN, assignMirrorState } from '$features/pgn/mirror';
import { GameStorage } from './GameStorage';
import { getCgConfig } from '$features/board/cgInstance';
import { buildPgn, buildMovePgn, buildPositionPgn } from '$features/pgn/buildPgn';
import { augmentPgnTree, addMoveToPgn, NULL_UCI } from '$features/pgn/augmentPgn';
import { playAiMove, startAiGame } from '$features/chessJs/puzzleLogic';
import { navigateNextMove, navigatePrevMove } from '$features/pgn/pgnNavigate';
import { updateBoard } from '$features/board/boardAnimation';
import { enginePositionProblem, illegalReason, isEnginePosition, openPosition } from '$features/chessJs/positions';
import { openingAt } from '$features/chessJs/openings';
import { BoardEditor } from '$stores/boardEditor.svelte';
import { getTurnFromFen, toDests } from '$features/chessJs/chessFunctions';
import { blunderNags } from '$features/pgn/nags';
import { getSystemShapes, parseCal, parseCsl, type PgnShapes } from '$features/board/arrows';
import { playSound } from '$features/audio/audio';
import { parsePGN, classifyMove, getPgnTagValue, isFen, setPgnTag } from '$features/pgn/pgnParsing';
import {
  setTrackedTimeout,
  clearTrackedTimeout,
  destroyTimeouts,
} from '$utils/toolkit/whiteElephantDraw';

export class GameStore {
  /*
   * GAME STATE
   */

  // --- Stores ---
  engineStore: EngineStore;
  timerStore: TimerStore;

  // --- Trackers ---
  lastSelected: Key | undefined = undefined;
  cgDrag: DragCurrent | undefined = undefined;
  // Square selected on pointer down, logged synchronously in ChessgroundBoard.svelte
  cgSelected: Key | undefined = undefined;
  animationTimeout: number | null = null;

  // --- Board State ---
  cg?: Api;
  lockBoard: (() => void) | null = null;

  // --- State variables ---

  playlistCache = $state.raw<PlaylistItem[]>([]);
  /**
   * Time left (ms) when the timed puzzle on this card ended: kept on the front once the clock
   * stops, and carried to the back side. null when the puzzle isn't timed or hasn't ended.
   */
  finishedClock = $state<number | null>(null);
  /** Cloze numbers the note had when it was loaded: any missing at save are cards to delete */
  loadedCardOrds: number[] = [];
  /** Highest cloze number this note has used; new cards are numbered above it (see assignCardOrds) */
  cardOrdHighWater = 0;
  #firstLoadDone = false;
  /** True when the editor is creating/editing a Cloze note (set by the export panel) */
  isClozeNote = false;
  /** Set while the open chapter's starting position is being edited on the board */
  boardEditor = $state.raw<BoardEditor | null>(null);
  /** A bare FEN is an engine card, except one typed into the editor to start a new game */
  #fenIsEngineCard = false;
  /** The chapter that was open before the current one, for switchToPreviousChapter */
  #previousChapterId: string | null = null;
  activeGameIndex = $state(0);
  rootGame = $state<CustomPgnGame | undefined>(undefined);
  // Core tracker for board and PGN updates
  pgnPath: PgnPath;
  puzzleScore: PuzzleScored;
  errorCount = $state(0);
  // Call PromotePopup
  pendingPromotion = $state<{ from: Square; to: Square } | null>(null);
  parseError = $state<string | null>(null);
  hasMadeMistake: boolean = false;
  wrongMove = $state<{ from: Square; to: Square } | null>(null);
  activeContextMenu = $state<{ path: PgnPath; x: number; y: number } | null>(null);

  // --- Private State ---
  #abortTreeBuild = false;
  #orientationOverride = $state(false);
  // PGN editor only: the side the open chapter is shown from. A chapter first opens facing
  // the side to move at the position it opens on; after that it keeps whatever it was last
  // showing (manual flips included), remembered per chapter.
  #editorOrientation = $state<CgColor>('white');
  #chapterOrientations = new Map<string, CgColor>();
  #viewOnly = $state(false);
  #trackedPathKey: string | undefined;
  /** Set when the tree changed under the board: the next board update redraws from the FEN */
  #snapBoard = false;
  #moveMap = new SvelteMap<string, CustomPgnMove>();
  #getPgn: () => string;
  #getBoardMode: () => BoardModes;
  #getChapterIdx: () => number;
  #getCardKey: () => number;
  #getConfig: () => UserConfigOpts;

  #storage: GameStorage;

  constructor(
    getPgn: () => string,
    getBoardMode: () => BoardModes,
    getChapterIdx: () => number,
    getConfig: () => UserConfigOpts,
    getPersist: () => boolean,
    getCardKey: () => number,
    engineStore: EngineStore,
    timerStore: TimerStore,
  ) {
    this.#getPgn = getPgn;
    this.#getBoardMode = getBoardMode;
    this.#getChapterIdx = getChapterIdx;
    this.#getCardKey = getCardKey;
    this.#getConfig = getConfig;

    this.engineStore = engineStore;
    this.timerStore = timerStore;

    // --- Stored States ---
    this.#storage = new GameStorage(getPersist());
    if (this.boardMode !== 'Viewer') this.#storage.clearGame();
    const initialPath = this.#storage.storedPath;
    this.pgnPath = $state(initialPath);
    this.#trackedPathKey = this.currentPathKey;
    this.puzzleScore = $state<PuzzleScored | null>(this.#storage.puzzleScore);

    // A timed puzzle's clock, once stopped for good, is kept for the player bar and the back side
    this.timerStore.onFinish = (remainingMs) => {
      if (!/^(Puzzle|Study)$/.test(this.boardMode)) return;
      this.finishedClock = remainingMs;
      this.#storage.set('chess_clock', String(Math.round(remainingMs)));
    };

    this.#setBoardMode(getBoardMode());

    (window as any).switchChapter = (index: number) => this.setActiveGame(index);
    (window as any).deletePgn = (index: number = this.activeGameIndex) => this.deletePlaylistItem(index);
    (window as any).saveCurPgn = () => this.#saveCurrentToCache();

    (window as any).insertNextPgn = (pgnText: string) => {
      let newItems = parseMultiPgn(pgnText, FLASHCARD_SECTION);
      if (newItems.length === 0) return;

      // By default the new chapter goes right after the current one, in the section its
      // copied tags give it
      let insertIndex = this.activeGameIndex + 1;

      // On a Cloze note a chapter made from a position is a new card, whatever section the
      // chapter it was made from is in. It joins the end of the existing cards, so it doesn't
      // push in ahead of them.
      if (this.isClozeNote) {
        newItems = newItems.map((item) => ({
          ...item,
          section: FLASHCARD_SECTION,
          pgn: setPgnTag(item.pgn, 'StudyName', FLASHCARD_SECTION),
        }));
        const lastCardIdx = this.playlistCache.findLastIndex((x) => x.section === FLASHCARD_SECTION);
        if (lastCardIdx !== -1) insertIndex = lastCardIdx + 1;
      }

      this.#insertChapters(newItems, insertIndex);
    };

    (window as any).addNewChapter = (pgnText: string) => {
      const newItems = parseMultiPgn(pgnText, 'User Imports');
      if (newItems.length > 0) {
        newItems.forEach(item => this.addPlaylistItem(item, false));
        this.setActiveGame(this.playlistCache.length - 1);
      }
    };

    $effect(() => {
      $inspect(this.pgnPath);
    });

    let trackedPgn = this.#getPgn();
    let trackedMode = this.boardMode;
    let trackedChapterIdx = this.#getChapterIdx();
    let trackedCardKey = this.#getCardKey();

    console.log(trackedChapterIdx);

    $effect(() => {
      const newPGN = this.#getPgn();
      const newMode = this.boardMode;
      const newChapterIdx = this.#getChapterIdx();
      const newCardKey = this.#getCardKey();

      // A new card in review reloads from the note's PGN like a new note would, even when it
      // shows the same PGN and chapter (a sibling card: Card 1, Card 2... of one note)
      const cardChanged = newCardKey !== trackedCardKey;
      const pgnChanged = newPGN !== trackedPgn || cardChanged;
      const modeChanged = newMode !== trackedMode;
      const chapterIdxChanged = newChapterIdx !== trackedChapterIdx  && this.playlistCache.length > 0;

      if (!pgnChanged && !modeChanged && !chapterIdxChanged) return;

      trackedPgn = newPGN;
      trackedMode = newMode;
      trackedChapterIdx = newChapterIdx;
      trackedCardKey = newCardKey;

      // A new card from the same note (cloze sibling) that also changes mode, or lands in a
      // non-Viewer mode, needs a full fresh load: mode setup, cleared storage, start position.
      const freshChapter = chapterIdxChanged && (modeChanged || newMode !== 'Viewer');

      if (pgnChanged || modeChanged || freshChapter) {
        console.log('pgnChanged, modeChanged');
        this.#resetGameState();

        const reloadCheck =
          pgnChanged ||
          freshChapter ||
          (/^Puzzle|Study$/.test(newMode) && this.getUserConfig.mirror) ||
          newMode === 'AI';

        if (pgnChanged) this.pgnPath = [];
        if (reloadCheck) this.#storage.clearGame();
        this.#setBoardMode(newMode);

        // Multi-PGN Parsing Intercept
        if (pgnChanged) {
          this.loadFromRawString(newPGN, newChapterIdx);
        } else if (freshChapter) {
          this.#loadChapterFresh(newChapterIdx);
        } else if (reloadCheck) {
          const targetItem = this.playlistCache[this.activeGameIndex];
          if (targetItem) this.#loadNewGame(targetItem.pgn);
          this.#runPostLoadScripts();
        }
      } else if (chapterIdxChanged) {
        console.log('chapterIdxChanged');
        // Same PGN, still in Viewer: switch chapter, keeping edits and navigation paths
        this.setActiveGame(newChapterIdx);
      }
    });

    // Move effects
    $effect(() => {
      if (!this.cg) return;
      const path = this.currentPathKey;
      if (path === this.#trackedPathKey) return;
      if (this.#snapBoard) {
        // The tracked move is gone (deleted), so updateBoard can't work out a move animation
        // from it: it would mistake a jump to the first move or the root for a normal step.
        this.#snapBoard = false;
        this.customAnimation({ preFen: this.fen, animate: false });
      } else {
        updateBoard(this);
      }
      this.#trackedPathKey = path;

      const newMove = this.currentMove;

      // Log PgnPath
      const logPgnPath = this.boardMode !== 'Viewer' && this.getUserConfig.storePgnPath;
      logPgnPath && this.#storage.set('chess_pgnPath', `${newMove?.pgnPath}`);

      if (this.boardMode === 'Viewer') {
        if (this.engineStore.enabled) {
          const enginePos = {
            fen: this.fen,
            startFen: this.startFen,
            uciMoves: this.currentMove?.historyUci ?? '',
          };
          this.engineStore.analyse(enginePos);
        }
      }

      if (/^(Puzzle|Study)$/.test(this.boardMode)) {
        const scoreCheck = this.getPuzzleScore;
        if (scoreCheck && scoreCheck !== this.puzzleScore) {
          this.puzzleScore = scoreCheck;
          this.#storage.set('chess_puzzle_score', scoreCheck);
        }
        this.errorCount = 0;
      }
    });

    // Set cg config
    $effect(() => {
      const config = this.boardConfig;
      const cg = this.cg;
      if (!cg) return;
      // Turning the board round replaces its elements at once. A redraw already waiting for the
      // next frame then draws the new arrows on the old elements, and Chessground takes the new
      // ones to be up to date, whatever they show. This runs between the two redraws ('' would
      // mean no arrows).
      if ('orientation' in config && config.orientation !== cg.state.orientation) {
        requestAnimationFrame(() => (cg.state.drawable.prevSvgHash = 'outdated'));
      }
      cg.set(config);
    });

    // Chessground only adds or removes the coordinates when it redraws the whole board
    $effect(() => {
      const show = this.getUserConfig.showCoordinates;
      const cg = this.cg;
      if (!cg || show === !!cg.state.dom.elements.container.querySelector('coords')) return;
      cg.set({ coordinates: show });
      cg.redrawAll();
    });

    // Keep the active playlist item's title/section in sync with live tag edits
    // (e.g. editing ChapterName or StudyName in the tag editor updates the sidebar)
    $effect(() => {
      const tags = this.rootGame?.tags;
      if (!tags) return;
      const getTag = (key: string) => {
        const val = tags[key];
        return typeof val === 'string' && val.trim() ? val.trim() : null;
      };
      const meta = derivePlaylistMeta(getTag);
      untrack(() => this.#syncActiveMeta(meta));
    });

    // Engine and line arrows
    $effect(() => {
      this.cg?.setAutoShapes(this.systemShapes);
    });
    // Pgn and User Arrows
    $effect(() => {
      this.cg?.setShapes(this.pgnShapes);
    });

    // Set fix viewonly CG bug
    let viewOnlyTrack = this.viewOnly;
    $effect(() => {
      if (this.viewOnly === viewOnlyTrack) return;
      if (viewOnlyTrack) this.cg?.redrawAll();
      viewOnlyTrack = this.viewOnly;
    });
  }

  /*
   * GETTERS
   */

  get boardMode(): BoardModes {
    return this.#getBoardMode();
  }

  get activePlaylistItem(): PlaylistItem | undefined {
    return this.playlistCache[this.activeGameIndex];
  }

  get getUserConfig(): UserConfigOpts {
    return this.#getConfig();
  }

  get startFen() {
    return this.rootGame?.tags?.FEN ?? DEFAULT_POSITION;
  }

  get aiDelayTime() {
    return this.getUserConfig.animationTime + 100;
  }

  get isPuzzleComplete() {
    if (!/^(Puzzle|Study)$/.test(this.boardMode) || !this.currentPathKey) return false;
    if (!this.hasNext) return true;

    return false;
  }

  get getPuzzleScore() {
    /*
     * We track mistakes and blunders in puzzle and Study mode and Scores Puzzle.
     * Mistakes: wrong moves played; Timer is 0
     * Fail: if strictScoring, any mistake; Blunder move played in puzzle
     * mode; errorCount > handicap
     * puzzleScores: if strictScoring [ pass, fail ]
     * else  [ perfect, pass, fail ]
     */
    if (this.puzzleScore) return this.puzzleScore;

    const isPuzzle = /^(Puzzle|Study)$/.test(this.boardMode);
    // We only score once per puzzle
    if (!isPuzzle) return null;

    // Any mistake is a fail if strictScoring
    const mistakeCheck = this.hasMadeMistake || this.timerStore.isOutOfTime;
    const isStrictMistake = this.getUserConfig.strictScoring && mistakeCheck;

    const isHandicapFail = this.errorCount > this.getUserConfig.handicap;

    if (isStrictMistake || isHandicapFail) {
      // if Fail
      return 'fail';
    } else if (this.isPuzzleComplete) {
      // Grade on puzzle completion
      const isPerfectScore =
        (this.getUserConfig.timer || this.getUserConfig.handicap) &&
        !mistakeCheck &&
        !this.getUserConfig.strictScoring;
      return isPerfectScore ? 'perfect' : 'pass';
    }
    return null;
  }

  // caches the string key (prevents repeated .join() calls)
  get currentPathKey() {
    return this.pgnPath.join(',');
  }

  // caches the Map lookup
  get currentMove() {
    return this.#moveMap.get(this.currentPathKey) || null;
  }

  get trackedMove() {
    // We track moves for undo logic
    const path = this.#trackedPathKey;
    return path ? this.#moveMap.get(path) : null;
  }

  get correctNextMoves(): Square[] {
    const nextPathCheck = navigateNextMove(this.pgnPath);
    const nextMove = this.getMoveByPath(nextPathCheck);
    if (!nextMove) return [];

    const moves: Square[] = [];
    const isBlunder = (move: CustomPgnMove) =>
      move.nag?.some((n) => blunderNags.includes(n) || n === '$6');
    // Check main line
    if (!isBlunder(nextMove)) {
      moves.push(nextMove.from);
    }

    // Check variations
    if (this.getUserConfig.acceptVariations && nextMove.variations) {
      nextMove.variations.forEach((v) => {
        if (!isBlunder(v[0])) {
          moves.push(v[0].from);
        }
      });
    }

    return moves;
  }

  // depends on cached currentMove
  get fen() {
    return this.currentMove?.after ?? this.startFen;
  }

  get viewOnly() {
    if (this.boardEditor) return false;
    if (this.isEngineCard && this.isPgnEditor) return true;
    return this.isPuzzleComplete || this.isCheckmate || this.isStalemate || this.#viewOnly;
  }

  /** True in the card creation / editing window, false in review */
  get isPgnEditor(): boolean {
    return window.__EDITOR_PGN__ !== undefined;
  }

  /** True when the open chapter is marked to be played against the engine */
  get isEngineCard(): boolean {
    return String(this.rootGame?.tags?.[ENGINE_CARD_TAG]) === 'true';
  }

  /** Whether the open chapter can be made an engine card or have its position edited */
  get canSetUpChapter(): boolean {
    return this.isPgnEditor && this.boardMode === 'Viewer' && this.rootGame?.moves.length === 0;
  }

  get playerColor(): CgColor {
    let color: CgColor = getTurnFromFen(this.startFen) === 'w' ? 'white' : 'black';
    const invert = this.#storage.flipPgnBool;
    if (invert) color = color === 'white' ? 'black' : 'white';

    return color;
  }

  get opponentColor(): CgColor {
    return this.playerColor === 'white' ? 'black' : 'white';
  }

  get orientation(): CgColor {
    if (window.__EDITOR_PGN__ !== undefined) {
      const side = this.#editorOrientation;
      if (!this.#orientationOverride) return side;
      return side === 'white' ? 'black' : 'white';
    }

    let orientation: CgColor = getTurnFromFen(this.startFen) === 'w' ? 'white' : 'black';
    const invertArray = [
      this.#storage.flipPgnBool,
      this.#storage.orientBool,
      this.#orientationOverride,
    ];
    for (const invert of invertArray) {
      if (invert) orientation = orientation === 'white' ? 'black' : 'white';
    }

    return orientation;
  }

  // depends on cached currentMove
  get turn(): Color {
    if (!this.currentMove) {
      // Ensure rootGame is loaded before accessing tags
      if (!this.rootGame) return 'w';
      return getTurnFromFen(this.startFen);
    }
    return this.currentMove.turn === 'w' ? 'b' : 'w';
  }

  // The "Raw" Calculation (Always calculates the freshest shapes)
  get systemShapes() {
    if (!this.cg || this.boardEditor) return [];

    const puzzleMode = /^(Puzzle|Study)$/.test(this.boardMode);
    if (this.boardMode === 'AI' || (puzzleMode && this.getUserConfig.disableAltLineArrows))
      return [];
    const prevMovePath = navigatePrevMove(this.pgnPath);
    const flipPgn = this.getUserConfig.flipPgn && this.boardMode === 'Puzzle';
    const isStartOfPuzzle =
      puzzleMode &&
      (!this.pgnPath.length ||
        (flipPgn && !prevMovePath.length))
    if (isStartOfPuzzle) return [];
    const redrawCachedShapes = this.boardMode === 'Puzzle' && this.turn === this.playerColor[0];
    const pgnPath = redrawCachedShapes ? prevMovePath : this.pgnPath;
    const engineStore = this.engineStore;
    return [
      ...getSystemShapes(pgnPath, this.#moveMap, this.boardMode),
      // Only spread engine shapes if the engine's eval matches our visual FEN. Never on a
      // puzzle, where they would give the answer away.
      ...(engineStore.enabled && this.boardMode === 'Viewer' ? engineStore.getShapes(this.fen) : []),
    ];
  }

  get pgnShapes() {
    if (this.boardMode !== 'Viewer') return [];

    if (this.boardEditor) return [];
    const shapesObject = this.hasPrev ? this.currentMove?.commentDiag : this.rootGame?.gameComment;

    return [...parseCal(shapesObject?.colorArrows), ...parseCsl(shapesObject?.colorFields)];
  }

  get boardConfig() {
    // GUARD: Don't calculate configuration for a dead board
    if (!this.cg) return {};

    return getCgConfig(this);
  }

  get hasNext() {
    // generate what the "next" path would be
    const nextPath = navigateNextMove(this.pgnPath);
    // check if that key exists in our map
    return this.#moveMap.has(nextPath.join(','));
  }

  get hasPrev() {
    return !!this.pgnPath.length;
  }

  get rootMoves() {
    return this.rootGame?.moves;
  }

  get dests() {
    return toDests(this.fen);
  }

  get isStalemate() {
    return this.currentMove?.isStalemate ?? false;
  }

  get inCheck() {
    if (!this.currentMove) return this.newChess(this.startFen).inCheck();
    return this.currentMove.isCheck;
  }

  get isCheckmate() {
    return this.currentMove?.isCheckmate ?? false;
  }

  get isDraw() {
    return this.currentMove?.isDraw ?? false;
  }

  get isGameOver() {
    return (
      this.currentMove?.isCheckmate || this.currentMove?.isStalemate || this.currentMove?.isDraw
    );
  }

  /** The last named opening on the way to the open position */
  get currentOpening(): string | undefined {
    for (let path = this.pgnPath; path.length; path = navigatePrevMove(path)) {
      const move = this.getMoveByPath(path);
      const opening = move && openingAt(move.after);
      if (opening) return opening.name;
    }
    return undefined;
  }

  get prevPath() {
    if (!this.pgnPath.length) return null;
    return navigatePrevMove(this.pgnPath);
  }

  /*
   * METHODS
   */

    /**
   * Appends a new item to the cache and optionally switches to it.
   */
  addPlaylistItem(item: PlaylistItem, switchToIt = true) {
    // Because playlistCache is $state.raw, we must reassign the array to trigger reactivity in Svelte 5 UI
    this.playlistCache = [...this.playlistCache, item];

    if (switchToIt) {
      this.setActiveGame(this.playlistCache.length - 1);
    }
  }

  /**
   * True when a chapter has nothing to play: no moves, and not an engine card. The open chapter is read from the live game tree,
   * because its cached PGN is only refreshed when it is saved or switched away from.
   */
  isChapterBlank(index: number): boolean {
    const item = this.playlistCache[index];
    if (!item) return true;
    if (this.isChapterEngineCard(index)) return false;
    if (index === this.activeGameIndex && this.rootGame) return this.rootGame.moves.length === 0;
    return !pgnHasMoves(item.pgn);
  }

  isChapterEngineCard(index: number): boolean {
    if (index === this.activeGameIndex && this.rootGame) return this.isEngineCard;
    return isEngineChapter(this.playlistCache[index]?.pgn ?? '');
  }

  /** Indexes of flashcard chapters with no moves: these would become blank cards */
  get blankCardIndexes(): number[] {
    return this.playlistCache
      .map((item, idx) => (item.section === FLASHCARD_SECTION && this.isChapterBlank(idx) ? idx : -1))
      .filter((idx) => idx !== -1);
  }

  setEngineCard(on: boolean) {
    if (!this.canSetUpChapter || !this.rootGame) return;
    if (on && enginePositionProblem(this.startFen)) return;
    this.rootGame.tags ??= {};
    if (on) this.rootGame.tags[ENGINE_CARD_TAG] = 'true';
    else delete this.rootGame.tags[ENGINE_CARD_TAG];
  }

  startBoardEdit() {
    if (!this.canSetUpChapter || this.boardEditor) return;
    this.engineStore.stop();
    this.boardEditor = new BoardEditor(this.startFen, () => this.cg);
  }

  /** Leaves the board editor, making its position the start of the chapter or dropping it */
  finishBoardEdit(apply: boolean) {
    const fen = this.boardEditor?.fen;
    if (!fen) return;
    this.boardEditor = null;
    if (apply && fen !== this.startFen) this.#setStartFen(fen);

    this.customAnimation({ preFen: this.fen, animate: false });
    if (this.engineStore.enabled && this.canAnalyse) {
      this.engineStore.analyse({ fen: this.fen, startFen: this.startFen, uciMoves: '' });
    }
  }

  #setStartFen(fen: string) {
    const item = this.playlistCache[this.activeGameIndex];
    if (!this.rootGame || !item) return;
    const tags = (this.rootGame.tags ??= {});
    if (fen === DEFAULT_POSITION) {
      delete tags.FEN;
      delete tags.SetUp;
    } else {
      tags.SetUp = '1';
      tags.FEN = fen;
    }
    if (enginePositionProblem(fen)) delete tags[ENGINE_CARD_TAG];

    // The sidebar goes by the cached copy: its thumbnail, and whether the position is legal
    const updated = [...this.playlistCache];
    updated[this.activeGameIndex] = {
      ...item,
      pgn: this.exportCurrentPgn() ?? item.pgn,
      fen,
      lastMove: [],
    };
    this.playlistCache = updated;
  }

  /**
   * Adds chapters from pasted text (a FEN, or one or more PGN games) to a sidebar section and
   * opens the first of them. Flashcards join the end of the existing cards, context chapters
   * the end of the list. Returns an error message, or null on success.
   */
  addChaptersFromText(text: string, section: string): string | null {
    let pgnText = text.trim();
    if (!pgnText) return 'Nothing to add.';

    // A bare FEN becomes an empty chapter starting from that position
    if (!pgnText.includes('[') && /^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+\s+[wb]\b/.test(pgnText)) {
      try {
        const fen = this.newChess(pgnText).fen();
        pgnText = fen === DEFAULT_POSITION ? '*' : `[SetUp "1"]\n[FEN "${fen}"]\n\n*`;
      } catch {
        return 'That FEN is not a valid position.';
      }
    }

    // The StudyName tag is what places a chapter in its section
    const newItems = parseMultiPgn(pgnText, section).map((item) => ({
      ...item,
      section,
      pgn: setPgnTag(item.pgn, 'StudyName', section),
    }));
    if (newItems.length === 0) return 'No game found in that text.';

    let insertIndex = this.playlistCache.length;
    if (section === FLASHCARD_SECTION) {
      const lastCardIdx = this.playlistCache.findLastIndex((x) => x.section === FLASHCARD_SECTION);
      insertIndex = lastCardIdx + 1;
    }
    this.#insertChapters(newItems, insertIndex);
    return null;
  }

  /** Splices chapters into the playlist and opens the first of them */
  #insertChapters(newItems: PlaylistItem[], insertIndex: number) {
    // Save the open chapter before indexes shift, then keep the index on that same chapter
    this.#saveCurrentToCache();
    const updatedCache = [...this.playlistCache];
    updatedCache.splice(insertIndex, 0, ...newItems);
    this.playlistCache = updatedCache;
    if (insertIndex <= this.activeGameIndex) this.activeGameIndex += newItems.length;

    this.setActiveGame(insertIndex);
  }

  /**
   * Makes a new chapter from a move in the open chapter and opens it on the position after
   * that move.
   *  - includeMove ("Explore move"): the chapter starts one move earlier and has the move as
   *    its first move, e.g. a puzzle whose first move is played for the user (Flip PGN).
   *  - otherwise ("Explore position"): an empty chapter starting from the position after it.
   */
  addChapterFromMove(move: CustomPgnMove, includeMove: boolean) {
    if (!this.rootGame) return;

    const pgnText = includeMove
      ? // buildMovePgn marks its PGN for the editor's own loader; a chapter doesn't need that
        buildMovePgn(this.rootGame, move).replace(/^\[_Flip "true"\]\n/, '')
      : this.exportPositionPgn(move.after);
    if (!pgnText || !(window as any).insertNextPgn) return;

    const chapterCount = this.playlistCache.length;
    (window as any).insertNextPgn(pgnText);
    // The new chapter opens at its start. With the move included, go to that move so the board
    // shows the position after it. The position is set outright, not animated, and the tracked
    // path is cleared first: when the chapter was made from the very first move, the old and
    // new paths are both [0], and the board update would otherwise see "no change" and leave
    // the start position showing.
    if (includeMove && this.playlistCache.length > chapterCount && this.rootGame.moves.length) {
      this.#snapBoard = true;
      this.#trackedPathKey = undefined;
      this.pgnPath = [0];
      this.#orientChapter();
    }
  }

  /**
   * Switches to the chapter that was open before the current one. Repeating it flips between
   * the two, like Alt+Tab.
   */
  switchToPreviousChapter() {
    const idx = this.playlistCache.findIndex((x) => x.id === this.#previousChapterId);
    if (idx !== -1) this.setActiveGame(idx);
  }

  /**
   * Removes an item from the cache by index.
   */
  deletePlaylistItem(index: number) {
    if (index < 0 || index >= this.playlistCache.length) return;
    if (this.playlistCache.length === 1) return; // Don't delete the last remaining game

    const isDeletingActive = index === this.activeGameIndex;

    // Remove from raw array
    const updated = [...this.playlistCache];
    updated.splice(index, 1);
    this.playlistCache = updated;

    // Adjust active index if necessary
    if (isDeletingActive) {
      // Go back to the chapter that was open before this one (e.g. the game a card was made
      // from), or failing that the neighbouring chapter
      const previousIdx = updated.findIndex((x) => x.id === this.#previousChapterId);
      const nextIndex = previousIdx !== -1 ? previousIdx : Math.min(index, updated.length - 1);
      this.activeGameIndex = -1; // Force reset so setActiveGame doesn't bail early
      this.setActiveGame(nextIndex);
    } else if (index < this.activeGameIndex) {
      this.activeGameIndex--; // Shift index down since an item before it was removed
    }
  }

  /**
   * Reorders items in the playlist using Drag and Drop
   */
  reorderPlaylist(fromIdx: number, toIdx: number) {
    if (
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= this.playlistCache.length ||
      toIdx >= this.playlistCache.length
    ) {
      return;
    }

    const updated = [...this.playlistCache];
    const [moved] = updated.splice(fromIdx, 1);
    updated.splice(toIdx, 0, moved);

    this.playlistCache = updated;

    // Adjust the activeGameIndex smoothly so the UI doesn't lose track of the current game
    if (this.activeGameIndex === fromIdx) {
      this.activeGameIndex = toIdx;
    } else {
      if (fromIdx < this.activeGameIndex && toIdx >= this.activeGameIndex) {
        this.activeGameIndex--;
      } else if (fromIdx > this.activeGameIndex && toIdx <= this.activeGameIndex) {
        this.activeGameIndex++;
      }
    }
  }

  /**
   * Replaces the active playlist item with updated title/section.
   * playlistCache is $state.raw, so the array must be reassigned for the sidebar to react.
   */
  #syncActiveMeta(meta: { section: string; title: string }) {
    const idx = this.activeGameIndex;
    const item = this.playlistCache[idx];
    if (!item || (item.title === meta.title && item.section === meta.section)) return;

    const updated = [...this.playlistCache];
    updated[idx] = { ...item, ...meta };
    this.playlistCache = updated;
  }

  /**
   * Serializes active edits and current navigation path back into the raw cache.
   */
  #saveCurrentToCache() {
    // A position still being edited is kept, like any other edit
    if (this.playlistCache[this.activeGameIndex]) this.finishBoardEdit(true);
    const currentItem = this.playlistCache[this.activeGameIndex];
    if (!currentItem || !this.rootGame) return;

    // 1. Export any modifications made to the tree back to a PGN string
    const updatedPgn = this.exportCurrentPgn();
    if (updatedPgn) {
      currentItem.pgn = updatedPgn;
    }

    // 2. Remember the exact move path they were viewing
    currentItem.curPath = $state.snapshot(this.pgnPath);

    // 3. Optional: Update thumbnail metadata to match their latest position
    if (this.currentMove) {
      currentItem.fen = this.fen;
      const uci = this.currentMove.historyUci?.split(' ').at(-1);
      if (uci && uci.length >= 4) {
        currentItem.lastMove = uci === NULL_UCI ? [] : [uci.slice(0, 2), uci.slice(2, 4)];
      }
    }
  }

  /**
   * Parses a raw multi-game PGN string, populates the cache, and loads index 0
   */
  loadFromRawString(rawMultiPgn: string, targetIdx = 0) {
    const items = parseMultiPgn(rawMultiPgn);

    // Give each flashcard chapter its Anki cloze number. Only a whole-note load does this:
    // chapters added later are numbered by the editor sidebar. The cloze field fallback is for
    // the note being edited, so it only applies to the editor's first load.
    const clozeField = this.#firstLoadDone ? undefined : window.__EDITOR_NOTE__?.clozeField;
    this.#fenIsEngineCard = !this.isPgnEditor || (!this.#firstLoadDone && !!window.__EDITOR_NOTE__);
    this.#firstLoadDone = true;
    const clozeMap = readClozeMap(rawMultiPgn, clozeField);
    for (const [ord, idx] of clozeMap) {
      if (items[idx]) items[idx].cardOrd = ord;
    }
    this.loadedCardOrds = [...clozeMap.keys()].filter((ord) => items[clozeMap.get(ord)!]);
    this.cardOrdHighWater = Math.max(0, ...this.loadedCardOrds);

    if (items.length > 0) {
      this.loadPlaylist(items, targetIdx);
    } else {
      // Fallback if parsing completely fails
      this.#loadNewGame(rawMultiPgn);
      this.#runPostLoadScripts();
    }
  }

  /**
   * Initializes the store with a new array of playlist items.
   */
  loadPlaylist(items: PlaylistItem[], startIndex = 0) {
    if (!items.length) return;

    this.playlistCache = items;
    this.#previousChapterId = null;
    this.#chapterOrientations.clear();
    this.activeGameIndex = Math.min(Math.max(0, startIndex), items.length - 1);

    const targetItem = this.playlistCache[this.activeGameIndex];

    // Load the initial game without triggering a cache save
    this.#loadNewGame(targetItem.pgn);
    if (targetItem.curPath && targetItem.curPath.length > 0) {
      this.pgnPath = [...targetItem.curPath];
    }
    this.#runPostLoadScripts();
  }

  /**
   * Loads a chapter from its cached PGN at the start position, for a new card.
   * Unlike setActiveGame it doesn't serialize the outgoing game (puzzle play may be mirrored/annotated)
   * or restore a saved navigation path, and it reloads even if the index is already active.
   */
  #loadChapterFresh(index: number) {
    if (index < 0 || index >= this.playlistCache.length) return;
    this.activeGameIndex = index;
    this.#loadNewGame(this.playlistCache[index].pgn);
    this.pgnPath = [];
    this.#runPostLoadScripts();
  }

  /**
   * Switches the active game index, preserving all edits and navigation states.
   */
  setActiveGame(index: number) {
    if (index < 0 || index >= this.playlistCache.length || index === this.activeGameIndex) {
      return;
    }

    // 1. Save current state before switching, and remember which chapter is being left
    this.#saveCurrentToCache();
    const leaving = this.playlistCache[this.activeGameIndex];
    if (leaving) {
      this.#previousChapterId = leaving.id;
      this.#chapterOrientations.set(leaving.id, this.orientation);
    }

    // 2. Update index and grab target item
    this.activeGameIndex = index;
    const targetItem = this.playlistCache[index];

    // 3. Hydrate target PGN into the active Svelte reactive tree
    this.#loadNewGame(targetItem.pgn);

    // 4. Restore their previous navigation path (if one was saved)
    if (targetItem.curPath && targetItem.curPath.length > 0) {
      // Verify path still exists in the newly loaded map before applying
      const checkKey = targetItem.curPath.join(',');
      if (this.#moveMap.has(checkKey) || checkKey === '0') {
        this.pgnPath = [...targetItem.curPath];
      } else {
        this.pgnPath = [];
      }
    } else {
      this.pgnPath = [];
    }

    // 5. Trigger board animations and engine hooks
    this.#runPostLoadScripts();
  }

  #setBoardMode(boardMode: BoardModes) {
    // handle config states when setting BoardModes
    this.engineStore.stopAndClear();
    this.timerStore.reset();
    // The back side shows where the front's clock stopped; a new puzzle starts without one
    this.finishedClock = boardMode === 'Viewer' ? this.#storage.finishedClock : null;

    if (boardMode !== 'Viewer') {
      this.pgnPath = [];
      this.#trackedPathKey = this.currentPathKey;
      this.puzzleScore = null;
    }

    if (this.boardMode === 'Viewer') {
      if (!this.getUserConfig.storePgnPath) {
        this.#trackedPathKey = undefined;
        this.pgnPath = [];
      }

      if (window.__EDITOR_PGN__) {
        // PGN Editor
        const flipPgnTag = getPgnTagValue(this.#getPgn(), '_Flip');
        if (flipPgnTag) {
          this.pgnPath = [0];
          this.#storage.set('chess_flipPgnBool', 'true');
        }
      }
    }

    if (boardMode !== 'Viewer') {
      // The side to move belongs to the opponent, who plays first: the puzzle, or the engine
      const shouldFlip = boardMode !== 'Study' && this.getUserConfig.flipPgn;
      this.#storage.set('chess_flipPgnBool', `${shouldFlip}`);
    }
    if (/^(Puzzle|Study)$/.test(boardMode)) {
      if (this.getUserConfig.randomOrientation)
        this.#storage.set('chess_randOrientBool', `${!Math.round(Math.random())}`);
    }
  }

  #loadNewGame(rawPGN: string) {
    // Parse rawPGN with mlieberts parser and augment with custom move information

    this.boardEditor = null;
    const parsedData = parsePGN(rawPGN);

    const parsedPgn = parsedData.parsedPgn;
    if (this.#fenIsEngineCard && isFen(rawPGN)) (parsedPgn.tags ??= {})[ENGINE_CARD_TAG] = 'true';
    // An engine card has no moves of its own. Opened from review in the editor, it comes with
    // the game just played, which isn't part of the card.
    const engineCard = String(parsedPgn.tags?.[ENGINE_CARD_TAG]) === 'true';
    if (engineCard && (this.isPgnEditor || this.boardMode !== 'Viewer')) parsedPgn.moves = [];
    const parsedFen = parsedPgn?.tags?.FEN ?? DEFAULT_POSITION;

    this.parseError = parsedData.error || null;

    // In the editor a manual flip belongs to the chapter it was made on (see #orientChapter)
    if (window.__EDITOR_PGN__ !== undefined) this.#orientationOverride = false;

    // Use the class state mapped in #setBoardMode
    let mirrorState = 'original';
    if (this.getUserConfig.mirror && this.boardMode !== 'Viewer') {
      mirrorState = assignMirrorState(parsedFen);
      // Tests pick the state; positions that can't be mirrored still stay as they are
      const forced = import.meta.env.DEV && (window as any).DEV_OVERRIDES?.mirrorState;
      if (forced && !parsedFen.split(' ')[2].match(/[KQkq]/)) mirrorState = forced;
      this.#storage.set('chess_mirrorState', `${mirrorState}`);
    }
    mirrorPGN(parsedPgn, this.#storage.mirrorState);

    // --- Restore custom moves from session storage if available ---
    const storedMovesStr = this.#storage.get('chess_rootMoves');
    // Only restore moves saved from this same chapter (legacy untagged arrays are accepted as-is)
    let storedMoves: CustomPgnMove[] | null = null;
    if (storedMovesStr) {
      try {
        const stored = JSON.parse(storedMovesStr);
        if (Array.isArray(stored)) storedMoves = stored;
        else if (stored?.chapter === this.activeGameIndex) storedMoves = stored.moves;
      } catch (e) {
        console.warn('Failed to parse stored moves', e);
      }
    }
    if (storedMoves) {
      try {
        parsedPgn.moves = storedMoves;
        this.rootGame = parsedPgn;
        this.#rebuildMoveMap(this.rootGame?.moves);
        return; // Bypass standard tree augmentation
      } catch (e) {
        console.warn('Failed to parse stored moves', e);
      }
    }
    // --------------------------------------------------------------

    // Try/catch to catch Invalid PGN errors
    try {
      // Augment on raw objects with a throwaway native map
      const tempMap = new Map<string, CustomPgnMove>();
      const startFen = parsedPgn.tags?.FEN ?? DEFAULT_POSITION;
      // An illegal position can be read through, but not practised
      const illegal = this.boardMode === 'Viewer' ? null : illegalReason(startFen);
      if (illegal) throw new Error(illegal);
      const chess = this.newChess(startFen);
      augmentPgnTree(parsedPgn.moves, [], chess, tempMap);

      // Assign to rootGame so Svelte deeply proxies the entire tree
      this.rootGame = parsedPgn;

      // Populate the reactive map with the newly minted proxies
      this.#moveMap.clear();
      this.#rebuildMoveMap(this.rootGame?.moves);
    } catch (e) {
      console.warn(e);
      this.parseError =
        e instanceof Error ? e.message : 'An unknown error occurred applying moves.';

      // Clear the corrupted moves so the app doesn't lock up or crash
      this.rootGame ??= { moves: [] };
      this.rootGame.moves = [];
      this.#moveMap.clear();
    }
  }

  /**
   * Sets which side the just-opened chapter is shown from (PGN editor): the side it was
   * last showing if it has been open before, otherwise the side to move at the position
   * it opened on.
   */
  #orientChapter() {
    const id = this.playlistCache[this.activeGameIndex]?.id;
    const remembered = id ? this.#chapterOrientations.get(id) : undefined;
    this.#editorOrientation = remembered ?? (this.turn === 'w' ? 'white' : 'black');
  }

  #runPostLoadScripts() {
    this.#orientChapter();
    // Load position with no animations
    this.customAnimation({ preFen: this.fen, animate: false });

    // Autorun scripts when new game instance has finished loading
    if (/^(Puzzle|Study)$/.test(this.boardMode)) {
      this.timerStore.start();
      this.timerStore.pause();
    }

    const isStartOfFlippedPuzzle =
      this.boardMode === 'Puzzle' && this.getUserConfig.flipPgn && this.hasNext;
    if (isStartOfFlippedPuzzle) {
      // Only play if we are at the very start of the puzzle
      if (!this.currentPathKey) {
        setTrackedTimeout(() => {
          playAiMove(this, 200);
        }, 200);
        setTrackedTimeout(() => {
          this.timerStore.resume();
        }, this.aiDelayTime);
      }
    } else if (/^(Puzzle|Study)$/.test(this.boardMode)) {
      setTrackedTimeout(() => {
        this.timerStore.resume();
      }, 200);
    } else if (this.boardMode === 'AI') {
      startAiGame(this);
    }
  }

  customAnimation(animation: { preFen: string | null; animate: boolean; postFen?: string }): void {
    /*
     * --- Control Chessground animations ---
     * Eg. default promotion isn't good so with this we can pass a fen with the pawn
     * moved and animate that, then with postFen we can change the pawn to
     * promotion choice with timeout
     */

    if (this.animationTimeout) {
      clearTrackedTimeout(this.animationTimeout);
      this.animationTimeout = null;
    }
    if (animation.preFen) {
      this.cg?.set({
        fen: animation.preFen,
        animation: {
          enabled: animation.animate,
          duration: this.getUserConfig.animationTime,
        },
      });
      // re-enable animation
      if (!animation.animate) {
        this.cg?.set({
          animation: {
            enabled: true,
            duration: this.getUserConfig.animationTime,
          },
        });
      }
    }

    if (animation.postFen) {
      this.animationTimeout = setTrackedTimeout(() => {
        const isSamePosition = this.fen === animation.postFen;
        if (isSamePosition) {
          this.cg?.set({ fen: animation.postFen });
        }
        this.animationTimeout = null;
      }, this.getUserConfig.animationTime);
    }
  }

  showHint() {
    let hintShapes: CustomShape[] = [];
    const hintSquares = this.correctNextMoves;

    hintSquares.forEach((sq, index) => {
      hintShapes.push({ orig: sq, brush: index === 0 ? 'green' : 'blue' });
    });

    // Select the first valid piece
    if (hintSquares.length && this.cg) {
      this.cg?.selectSquare(hintSquares[0], true);
    }

    this.cg?.setShapes([...this.cg?.state.drawable.shapes, ...hintShapes]);
  }

  // --- Internal ---

  #resetGameState() {
    this.cg?.cancelPremove(); // it was meant for the game being left
    this.cg?.setAutoShapes([]); // so were the arrows: turning the board round draws it at once
    this.errorCount = 0;
    this.cgSelected = undefined;
    this.cgDrag = undefined;
    this.pendingPromotion = null;
    this.wrongMove = null;
    this.hasMadeMistake = false;
    this.#viewOnly = false;
    this.engineStore.stop();
    this.engineStore.enabled = false;
    destroyTimeouts();
  }

  // --- Storage Helpers ---
  saveMovesToStorage() {
    if (!this.rootGame?.moves) return;
    // Tag with the chapter so these moves are never restored into a different chapter
    this.#storage.set(
      'chess_rootMoves',
      JSON.stringify({ chapter: this.activeGameIndex, moves: $state.snapshot(this.rootGame!.moves) }),
    );
  }

  #rebuildMoveMap(moves: CustomPgnMove[]) {
    for (const move of moves) {
      this.#moveMap.set(move.pgnPath.join(','), move);
      if (move.variations) {
        for (const variationLine of move.variations) {
          this.#rebuildMoveMap(variationLine);
        }
      }
    }
  }

  setGameComment(text?: string) {
    if (!text) {
      if (this.rootGame?.gameComment?.comment) delete this.rootGame.gameComment.comment; // Erase it
    } else if (this.rootGame) {
      this.rootGame.gameComment = {
        ...(this.rootGame?.gameComment || {}),
        comment: text,
      };
    }
  }

  setMoveLineComment(path: PgnPath, comment?: string) {
    const resolved = this.resolvePath(path);
    if (!resolved) return;

    if (comment === undefined) {
      delete resolved.container[resolved.index].commentMove;
    } else {
      resolved.container[resolved.index].commentMove = comment;
    }
  }

  setMoveComment(path: PgnPath, comment?: string) {
    const resolved = this.resolvePath(path);
    if (!resolved) return;

    if (comment === undefined) {
      delete resolved.container[resolved.index].commentAfter;
    } else {
      resolved.container[resolved.index].commentAfter = comment;
    }
  }

  setMoveNags(path: PgnPath, nags: string[]) {
    const resolved = this.resolvePath(path);
    if (!resolved) return;

    resolved.container[resolved.index].nag = nags;
  }

  /**
   * Stores the shapes drawn on the board (arrows, highlighted squares) on the current move,
   * or on the game comment at the start position. Called whenever the user draws or erases,
   * so the position's shapes always match what is on the board. Like any other edit, this only
   * reaches the note when it is saved from the PGN editor.
   */
  embedDrawnShapes(drawnShapes: PgnShapes) {
    // Puzzle hints and the like are drawn for the user; only the viewer's shapes are theirs
    if (this.boardMode !== 'Viewer') return;

    const target = this.hasPrev ? this.currentMove : this.rootGame;
    if (!target) return;
    const key = this.hasPrev ? 'commentDiag' : 'gameComment';
    (target as any)[key] = {
      ...((target as any)[key] || {}),
      colorArrows: drawnShapes.colorArrows,
      colorFields: drawnShapes.colorFields,
    };
  }

  openContextMenu(path: PgnPath, x: number, y: number) {
    this.activeContextMenu = { path, x, y };
  }

  closeContextMenu() {
    this.activeContextMenu = null;
  }

  // --- Navigation Helpers ---

  next() {
    if (this.hasNext) {
      this.pgnPath = [...navigateNextMove(this.pgnPath)];
    }
  }

  prev() {
    if (this.pgnPath.length > 0) {
      this.pgnPath = [...navigatePrevMove(this.pgnPath)];
    }
  }

  last() {
    const currentPath = this.getLastMovePath();

    if (currentPath !== this.pgnPath) {
      this.pgnPath = [...currentPath];
    }
  }

  reset() {
    this.pgnPath = [];
    if (this.boardMode !== 'Viewer') {
      this.finishedClock = null;
      this.#storage.set('chess_clock', '');
      this.timerStore.reset();
      this.#resetGameState();
      this.#runPostLoadScripts();
    }
  }

  viewSolution() {
    // Force a fail state so puzzle scoring registers it
    this.puzzleScore = 'fail';
    this.timerStore.stop();
    this.#viewOnly = true;

    const playNext = () => {
      if (this.isPuzzleComplete || !this.hasNext) return;
      this.next();
      setTrackedTimeout(playNext, this.aiDelayTime || 500);
    };

    playNext();
  }

  getMoveByPath(path: PgnPath): CustomPgnMove | null {
    const pathKey = path.join(',');
    return this.#moveMap.get(pathKey) || null;
  }

  getLastMovePath(path: PgnPath = this.pgnPath): PgnPath {
    let currentPath = path;

    while (true) {
      const nextPath = navigateNextMove(currentPath);
      if (!this.#moveMap.has(nextPath.join(','))) break;
      currentPath = nextPath;
    }

    return currentPath;
  }

  getDrawType(move: CustomPgnMove): DrawTypes | null {
    if (!move?.isDraw) return null;

    if (move.isStalemate) {
      return 'Draw: Stalemate';
    } else if (move.isThreefoldRepetition) {
      return 'Draw: Threefold Repetition';
    } else if (move.isDrawByFiftyMoves) {
      return 'Draw: Fifty Moves';
    } else if (move.isInsufficientMaterial) {
      return 'Draw: Insufficient Material';
    }
    return 'Draw: By Agreement'; // Fallback string
  }

  // --- CG Board ---

  loadCgInstance = (node: HTMLDivElement) => {
    if (!node) return;
    // Initialize Chessground
    this.cg = Chessground(node, { fen: this.fen, ...this.boardConfig });

    // Chessground follows the board's size by itself, but it also remembers where the board is
    // on screen, and nothing reports a move without a resize. So forget that as a tap starts
    // (capture: before Chessground reads it), and it is measured again for that tap.
    const forgetPosition = () => this.cg?.state.dom.bounds.clear();
    node.addEventListener('pointerdown', forgetPosition, { capture: true });

    // Automatically routes multi-PGN strings into the cache and handles post-load scripts.
    // Open on the card's own chapter (StartChapter / ClozeMap), not whichever chapter is first.
    this.loadFromRawString(this.#getPgn(), this.#getChapterIdx());

    return {
      destroy: () => {
        node.removeEventListener('pointerdown', forgetPosition, { capture: true });
        this.cg?.destroy();
        this.cg = undefined; // IMMEDIATELY sever the connection
      },
    };
  };

  /** True when the loaded game is a mirrored copy of the note's PGN (Mirror option) */
  get isMirrored(): boolean {
    return this.#storage.mirrorState !== 'original';
  }

  /** True while the user has flipped the board from its default orientation */
  get isFlipped(): boolean {
    return this.#orientationOverride;
  }

  // toggle orientation helper
  toggleOrientation() {
    this.cg?.toggleOrientation();
    this.#orientationOverride = !this.#orientationOverride;
    playSound('castle');
  }

  addMove(move: Move) {
    if (!this.rootGame || (this.isEngineCard && this.isPgnEditor)) return;
    const chess = this.newChess(this.fen);
    const newPath = addMoveToPgn(move, this.pgnPath, this.#moveMap, this.rootGame?.moves, chess);
    // update local state

    if (/^(Puzzle|Study)$/.test(this.boardMode)) {
      const wrongMoveObj = this.getMoveByPath(newPath);
      if (wrongMoveObj) {
        if (!wrongMoveObj.nag) wrongMoveObj.nag = [];
        if (!wrongMoveObj.nag.includes('$1001')) wrongMoveObj.nag.push('$1001');
      }
      this.saveMovesToStorage();
    } else {
      this.pgnPath = newPath;
    }
  }

  /**
   * The full multi-chapter PGN with all edits applied: the active chapter is serialized
   * into the cache first, and chapters edited earlier were saved there on switch.
   * This is what should be written back to the note.
   */
  exportFullPgn(): string | null {
    if (this.playlistCache.length === 0) return this.exportCurrentPgn();
    this.#saveCurrentToCache();
    return joinPlaylistPgn(this.playlistCache) || null;
  }

  exportCurrentPgn(mirror = 'original'): string | null {
    if (!this.rootGame?.moves) return null;
    // const game = $state.snapshot(this.rootGame);
    const game = $state.snapshot(this.rootGame);
    if (mirror !== 'original' && mirror !== this.#storage.mirrorState) mirrorPGN(game, 'original');

    this.#injectCachedEvals(game);
    return buildPgn(game);
  }

  exportMovePgn(path: PgnPath): string | null {
    const move = this.getMoveByPath(path);
    if (!this.rootGame || !move) return null;

    return buildMovePgn(this.rootGame, move);
  }

  exportPositionPgn(fen: string = this.fen): string | null {
    if (!this.rootGame) return null;

    return buildPositionPgn(this.rootGame, fen);
  }

  /**
   * Walks forward from the current move, evaluating each position and tagging the move with a
   * quality NAG and its evaluation. Uses the batch engine and time per move from the config,
   * and hands back to the user's engine afterwards.
   *
   * Stops at the end of the line, or as soon as the user takes over: the position is changed
   * by hand (navigation, a new move, another chapter), the engine is switched off, analysis
   * is paused/resumed, or stopAnalyseLine is called.
   */
  isAnalysingLine = $state(false);
  #analyseLineRun = 0;

  stopAnalyseLine() {
    this.#analyseLineRun++;
    this.engineStore.stop(); // Don't wait out the move being thought about
  }

  /** False on an illegal position, which the engine can't be given */
  get canAnalyse() {
    return isEnginePosition(this.startFen) && isEnginePosition(this.fen);
  }

  async analyseLine() {
    if (this.isAnalysingLine || !this.hasNext || !this.engineStore.enabled) return;
    if (!this.canAnalyse) return;

    const run = ++this.#analyseLineRun;
    const game = this.rootGame;
    const pausedAtStart = this.engineStore.paused;
    // The position this run expects to be on; only its own next() call moves it
    let expectedPath = this.currentPathKey;

    const interrupted = () =>
      run !== this.#analyseLineRun ||
      this.rootGame !== game ||
      this.currentPathKey !== expectedPath ||
      !this.engineStore.enabled ||
      this.engineStore.paused !== pausedAtStart;

    const moveTime = Math.max(0.1, Number(this.getUserConfig.batchMoveTime) || 0.4) * 1000;

    // false = the user took over (or the engine failed) and the run should end
    const think = async (pos: EnginePosition) => {
      try {
        await this.engineStore.requestMove(pos, moveTime);
      } catch {
        return false;
      }
      return !interrupted();
    };

    this.isAnalysingLine = true;
    try {
      await this.engineStore.withEngine(this.getUserConfig.batchEngineIndex, async () => {
        if (interrupted()) return;

        // A move is graded by comparing the evaluation before and after it, so the first
        // move needs the position before it evaluated too (an engine swap clears old results)
        const first = this.currentMove;
        if (first && this.engineStore.getCachedWinChance(first.before) === undefined) {
          const uciMoves = (first.historyUci || '').split(' ').slice(0, -1).join(' ');
          if (!(await think({ fen: first.before, startFen: this.startFen, uciMoves }))) return;
        }

        while (this.hasNext) {
          const pos = {
            fen: this.fen,
            startFen: this.startFen,
            uciMoves: this.currentMove?.historyUci || '',
          };
          if (!(await think(pos))) return;

          const move = this.currentMove;
          if (move) {
            // Written onto the move now: the stored analysis is cleared when the engine
            // is swapped back
            const evalText = this.#moveEvalText(move);
            if (evalText) {
              move.commentDiag ??= {};
              move.commentDiag.eval = evalText;
            }

            const curWinChance = this.engineStore.getCachedWinChance(move.after);
            const prevWinChance = this.engineStore.getCachedWinChance(move.before);
            // 0 is a real chance: being mated
            if (curWinChance !== undefined && prevWinChance !== undefined) {
              const nag = classifyMove(prevWinChance, curWinChance);
              if (nag && !move.nag.includes(nag)) move.nag.push(nag);
            }
          } else if (this.rootGame) {
            this.rootGame.gameComment ??= {};
            this.rootGame.gameComment.eval = this.engineStore.getCachedEval(this.startFen);
          }

          this.next();
          expectedPath = this.currentPathKey;
        }
      });
    } finally {
      this.isAnalysingLine = false;
      this.#resumeLiveAnalysis();
    }
  }

  /** Points live analysis back at the position on the board (after a batch job) */
  #resumeLiveAnalysis() {
    if (!this.engineStore.enabled || this.boardMode !== 'Viewer') return;
    this.engineStore.analyse({
      fen: this.fen,
      startFen: this.startFen,
      uciMoves: this.currentMove?.historyUci ?? '',
    });
  }

  /** The stored evaluation of the position after a move, as PGN eval text ("+0.35", "#-3") */
  #moveEvalText(move: CustomPgnMove): string | undefined {
    const bestLine = this.engineStore.getCachedAnalysis(move.after)?.lines[0];
    if (!bestLine) return undefined;

    if (bestLine.isMate) {
      let mateScore = bestLine.scoreNormalized;

      // Reconstruct the mate distance from the perspective of the move played
      if (mateScore > 0 && move.turn === 'w') {
        mateScore += 1;
      } else if (mateScore < 0 && move.turn === 'b') {
        mateScore -= 1;
      }
      return `#${mateScore}`;
    }

    const val = bestLine.scoreNormalized / 100;
    return val > 0 ? `+${val.toFixed(2)}` : `${val.toFixed(2)}`;
  }

  cancelTreeBuild() {
    this.#abortTreeBuild = true;
    this.engineStore.stop(); // Instantly kill any ongoing engine evaluation
  }

  async buildAdaptiveTree(
    maxDepth: number,
    moveTime: number = 500,
    cpMargin: number = 50,
    heroOnly: boolean = true,
    heroColor: Color = this.turn,
    engineIndex: number = this.getUserConfig.batchEngineIndex,
  ) {
    if (!this.engineStore.enabled || !this.rootGame || !this.canAnalyse) return;
    this.#abortTreeBuild = false;

    const bgChess = this.newChess(this.fen);

    const exploreNode = async (
      currentPath: PgnPath,
      currentDepth: number,
      currentFen: string,
      historyUci: string,
    ) => {
      if (this.#abortTreeBuild || currentDepth >= maxDepth) return;

      bgChess.load(currentFen);
      if (bgChess.isGameOver()) return;

      const pos: EnginePosition = {
        fen: currentFen,
        startFen: this.startFen,
        uciMoves: historyUci,
      };

      // Now holds objects containing the move and its exact evaluation
      let validMovesData: AnalysisScore[] = [];

      const noBranch = heroOnly && bgChess.turn() !== heroColor;

      validMovesData = await this.engineStore.adaptiveSearch(pos, moveTime, cpMargin, noBranch);

      // Unpack the object in the loop
      for (const { uci, score, isMate } of validMovesData) {
        if (this.#abortTreeBuild || !this.engineStore.enabled || !this.rootGame) break;
        bgChess.load(currentFen);

        const from = uci.substring(0, 2) as Square;
        const to = uci.substring(2, 4) as Square;
        const promotion = uci.length > 4 ? uci.substring(4, 5) : undefined;

        let moveObj;
        try {
          moveObj = bgChess.move({ from, to, promotion });
        } catch (e) {
          continue;
        }

        if (!moveObj) continue;

        // --- PREVENT TREE DUPLICATION ---
        let existingPath: PgnPath | null = null;
        let nextPathCandidate: PgnPath =
          currentPath.length === 0 ? [0] : currentPath.with(-1, (currentPath.at(-1) as number) + 1);

        const collisionMove = this.#moveMap.get(nextPathCandidate.join(','));

        if (collisionMove) {
          if (collisionMove.san === moveObj.san) {
            existingPath = collisionMove.pgnPath;
          } else if (collisionMove.variations) {
            for (const v of collisionMove.variations) {
              if (v[0].san === moveObj.san) {
                existingPath = v[0].pgnPath;
                break;
              }
            }
          }
        }

        let nextPath: PgnPath;
        if (existingPath) {
          nextPath = existingPath;
        } else {
          nextPath = addMoveToPgn(
            moveObj,
            currentPath,
            this.#moveMap,
            this.rootGame!.moves,
            bgChess,
          );
        }

        // Manually stamp the evaluation onto the move node
        const addedMove = this.#moveMap.get(nextPath.join(','));
        if (addedMove) {
          addedMove.commentDiag ??= {};
          if (isMate) {
            addedMove.commentDiag.eval = `#${score}`;
          } else {
            const val = score / 100;
            addedMove.commentDiag.eval = val > 0 ? `+${val.toFixed(2)}` : `${val.toFixed(2)}`;
          }
        }

        const nextHistoryUci = historyUci ? `${historyUci} ${uci}` : uci;
        await exploreNode(nextPath, currentDepth + 1, bgChess.fen(), nextHistoryUci);
      }
    };

    this.timerStore.pause();
    this.#viewOnly = true;

    try {
      // Runs on the chosen engine, then hands back to the user's own engine
      await this.engineStore.withEngine(engineIndex, () =>
        exploreNode(this.pgnPath, 0, this.fen, this.currentMove?.historyUci || ''),
      );
    } finally {
      this.#recalculateTree();
      this.#viewOnly = false;
      this.#resumeLiveAnalysis();
    }
  }

  // Recursive helper to traverse the move tree
  // Accepts the whole game (root call) or a variation's move list (recursive calls)
  #injectCachedEvals(game: CustomPgnGame | CustomPgnMove[]) {
    const isGame = !Array.isArray(game);
    if (isGame && game.tags) {
      const rootEvalStr = this.engineStore.getCachedEval(this.startFen);
      if (rootEvalStr) {
        game.gameComment ??= {};
        game.gameComment.eval = rootEvalStr;
      }
    }

    const moves = isGame ? game.moves : game;
    for (const move of moves) {
      const evalText = this.#moveEvalText(move);
      if (evalText) {
        move.commentDiag ??= {};
        move.commentDiag.eval = evalText;
      }

      if (move.variations) {
        for (const variation of move.variations) {
          this.#injectCachedEvals(variation);
        }
      }
    }
  }

  // --- Move Tree Manipulation ---

  // Helper to find the exact array and index of a move
  resolvePath(path: PgnPath): { container: CustomPgnMove[]; index: number } | null {
    if (!this.rootGame?.moves || path.length === 0) return null;
    let currentArray = this.rootGame?.moves;

    for (let i = 0; i < path.length; i++) {
      const token = path[i];
      if (typeof token === 'number') {
        if (i === path.length - 1) return { container: currentArray, index: token };
      } else if (token === 'v') {
        const parentIndex = path[i - 1] as number;
        const varIndex = path[i + 1] as number;
        currentArray = currentArray[parentIndex].variations![varIndex];
        i++; // skip varIndex
      }
    }
    return null;
  }

  // Safely rebuilds the map and paths after a structural mutation
  #recalculateTree() {
    if (!this.rootGame) return;

    // Strip proxies for fast traversal
    const rawMoves = $state.snapshot(this.rootGame?.moves);
    const tempMap = new Map<string, CustomPgnMove>();
    const chess = this.newChess(this.startFen);

    augmentPgnTree(rawMoves, [], chess, tempMap);

    // Re-assign to re-proxy
    this.rootGame.moves = rawMoves;

    // Rebuild proxy map
    this.#moveMap.clear();
    this.#rebuildMoveMap(this.rootGame?.moves);

    // Fallback pgnPath if current one was deleted/moved
    let checkPath = [...this.pgnPath];
    while (checkPath.length > 0 && !this.#moveMap.has(checkPath.join(','))) {
      checkPath = navigatePrevMove(checkPath);
    }
    this.pgnPath = checkPath;
  }

  deleteMove(path: PgnPath) {
    const resolved = this.resolvePath(path);
    if (!resolved) return;

    // If the board is on a move being deleted (the move itself, later moves in its line, or
    // their variations), step back to the position before it. Without this the old path can
    // still resolve, to a different move (a sibling variation shifts into the freed slot),
    // and the board would keep showing a position that no longer matches the path.
    const cur = this.pgnPath;
    const lineDepth = path.length - 1;
    const onDeletedLine =
      cur.length >= path.length &&
      path.slice(0, lineDepth).every((part, i) => part === cur[i]) &&
      (cur[lineDepth] as number) >= (path[lineDepth] as number);
    let nextPath: PgnPath | null = onDeletedLine ? navigatePrevMove(path) : null;

    resolved.container.splice(resolved.index);

    // Clean up empty variation arrays so they don't crash the renderer
    if (resolved.container.length === 0 && path.includes('v')) {
      const vIndex = path.lastIndexOf('v');
      const parentPath = path.slice(0, vIndex);
      const varListIndex = path[vIndex + 1] as number;

      const parentResolved = this.resolvePath(parentPath);
      if (parentResolved) {
        const parentMove = parentResolved.container[parentResolved.index];
        if (parentMove.variations) {
          parentMove.variations.splice(varListIndex, 1);

          // Later sibling variations move down one slot: follow the board's own line if it is in one
          const curVarIndex = cur[vIndex + 1];
          if (
            !nextPath &&
            typeof curVarIndex === 'number' &&
            curVarIndex > varListIndex &&
            path.slice(0, vIndex + 1).every((part, i) => part === cur[i])
          ) {
            nextPath = cur.with(vIndex + 1, curVarIndex - 1);
          }
          if (parentMove.variations.length === 0) {
            parentMove.variations = [];
          }
        }
      }
    }
    if (nextPath) {
      this.pgnPath = nextPath;
      this.#snapBoard = true;
    }
    this.#recalculateTree();
  }

  promoteVariation(path: PgnPath) {
    if (!path.includes('v')) return;
    const vIndex = path.lastIndexOf('v');
    const varListIndex = path[vIndex + 1] as number;
    if (varListIndex === 0) return; // Already top variation

    const parentPath = path.slice(0, vIndex);
    const resolvedParent = this.resolvePath(parentPath);
    if (!resolvedParent) return;

    const vars = resolvedParent.container[resolvedParent.index].variations;
    if (!vars) return;

    // Swap variation up
    [vars[varListIndex - 1], vars[varListIndex]] = [vars[varListIndex], vars[varListIndex - 1]];
    this.#recalculateTree();
  }

  makeMainline(path: PgnPath) {
    if (!path.includes('v')) return;
    const vIndex = path.lastIndexOf('v');
    const varListIndex = path[vIndex + 1] as number;

    const parentPath = path.slice(0, vIndex);
    const resolvedParent = this.resolvePath(parentPath);
    if (!resolvedParent) return;

    const container = resolvedParent.container;
    const parentMoveIndex = resolvedParent.index;

    // Extract the old mainline from the branch point
    const oldMainlineTail = container.splice(parentMoveIndex);
    const oldBaseMove = oldMainlineTail[0];

    // Extract the new mainline (the selected variation)
    if (!oldBaseMove.variations) return;
    const newMainlineTail = oldBaseMove.variations.splice(varListIndex, 1)[0];
    const newBaseMove = newMainlineTail[0];

    // Reassign variations: old mainline becomes a variation of the new base move
    if (!newBaseMove.variations) newBaseMove.variations = [];
    newBaseMove.variations.push(oldMainlineTail);
    if (oldBaseMove.variations.length > 0) {
      newBaseMove.variations.push(...oldBaseMove.variations);
    }
    oldBaseMove.variations = []; // Clear them from old base move

    // Check if we are swapping the very first move of the entire game
    const isRootBranch = container === this.rootGame?.moves && parentMoveIndex === 0;

    if (isRootBranch) {
      // Swap gameComment and newBaseMove.commentMove
      const oldGameComment = this.rootGame?.gameComment?.comment;
      const newLineComment = newBaseMove.commentMove;

      if (newLineComment) {
        if (!this.rootGame!.gameComment) this.rootGame!.gameComment = { comment: newLineComment };
        else this.rootGame!.gameComment.comment = newLineComment;
      } else {
        if (this.rootGame?.gameComment) delete this.rootGame!.gameComment;
      }

      if (oldGameComment) {
        oldBaseMove.commentMove = oldGameComment;
      } else {
        delete oldBaseMove.commentMove;
      }

      // The new mainline base move has no line comment, it uses gameComment
      delete newBaseMove.commentMove;
    } else {
      // Swap commentMove between the old base move and new base move
      const oldLineComment = oldBaseMove.commentMove;
      const newLineComment = newBaseMove.commentMove;

      if (newLineComment) {
        oldBaseMove.commentMove = newLineComment;
      } else {
        delete oldBaseMove.commentMove;
      }

      if (oldLineComment) {
        newBaseMove.commentMove = oldLineComment;
      } else {
        delete newBaseMove.commentMove;
      }
    }

    // Insert the new mainline into the tree
    container.push(...newMainlineTail);

    this.#recalculateTree();
  }

  setPendingPromotion(from: Square, to: Square) {
    this.pendingPromotion = { from, to };
    this.timerStore.pause();
  }

  cancelPromotion() {
    this.pendingPromotion = null;
    this.timerStore.resume();
    this.customAnimation({ preFen: this.fen, animate: true });
  }

  // --- Chess js ---
  newChess(fen?: string) {
    return openPosition(fen);
  }

  destroy() {
    this.#resetGameState();
    this.rootGame = undefined;
    this.#moveMap.clear();
    this.cg?.destroy();
    this.cg = undefined;
    delete (window as any).switchChapter;
    delete (window as any).deletePgn;
    delete (window as any).saveCurPgn;
    delete (window as any).insertNextPgn;
    delete (window as any).addNewChapter;
  }
}
