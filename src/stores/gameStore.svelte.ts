import { isEditorPage } from '$anki/pageData';
import type { Card } from '$anki/card';
import type { Color as CgColor, Key } from '@lichess-org/chessground/types';
import type { Api } from '@lichess-org/chessground/api';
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

import type { EngineStore, EnginePosition } from './engineStore.svelte';
import type { TimerStore } from '$stores/timerStore.svelte';
import type { UserConfigOpts } from '$Types/UserConfig';
import { opensEngineCard, ENGINE_CARD_TAG, type PlaylistItem } from '$features/pgn/pgnMulti';

import { DEFAULT_POSITION } from 'chess.js';
import { Chessground } from '@lichess-org/chessground';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

import { mirrorPGN, assignMirrorState } from '$features/pgn/mirror';
import { GameStorage } from './GameStorage';
import { getCgConfig } from '$features/board/cgInstance';
import { buildPgn, buildMovePgn } from '$features/pgn/buildPgn';
import { augmentPgnTree, addMoveToPgn, NULL_UCI } from '$features/pgn/augmentPgn';
import { isPuzzleMode } from '$features/chessJs/boardModes';
import { Playback } from '$features/chessJs/playback';
import { playOpponentMove, startAiGame } from '$features/chessJs/puzzleLogic';
import { scorePuzzle } from '$features/chessJs/puzzleScore';
import { showViewer } from '$anki/actions';
import { navigateNextMove, navigatePrevMove } from '$features/pgn/pgnNavigate';
import { BoardPieces } from '$features/board/boardPieces';
import { enginePositionProblem, illegalReason, isEnginePosition, openPosition } from '$features/chessJs/positions';
import { Chapters } from './chapters.svelte';
import { BatchAnalysis } from '$features/engine/batchAnalysis.svelte';
import { saveEvals } from '$features/engine/moveEvals';
import { openingAt } from '$features/chessJs/openings';
import { BoardEditor } from '$stores/boardEditor.svelte';
import { getTurnFromFen, toDests } from '$features/chessJs/chessFunctions';
import { blunderNags } from '$features/pgn/nags';
import { getSystemShapes, parseCal, parseCsl, type PgnShapes } from '$features/board/arrows';
import { moveAudio, playSound } from '$features/audio/audio';
import { parsePGN, getPgnTagValue } from '$features/pgn/pgnParsing';
import { setTrackedTimeout, destroyTimeouts } from '$utils/toolkit/whiteElephantDraw';

/** Where a card's game comes from, and how it asks to be played */
export type CardSource = Pick<Card, 'rawPgn' | 'boardMode' | 'chapterIdx'>;

export class GameStore {
  /*
   * GAME STATE
   */

  // --- Stores ---
  engineStore: EngineStore;
  timerStore: TimerStore;

  /** Analyse PGN, and building a tree */
  batch = new BatchAnalysis(this);

  chapters = new Chapters(this);

  // --- Trackers ---
  /** Set on pointer down in ChessgroundBoard.svelte, before Chessground handles the click */
  selectedBeforeClick: Key | undefined = undefined;

  // --- Board State ---
  cg?: Api;
  /** Moves the pieces. To show the open position, use snapBoard and slideBoard. */
  pieces = new BoardPieces(
    () => this.cg,
    () => this.getUserConfig.animationTime,
  );
  /** Moves playing themselves on a puzzle. The user can't move meanwhile, and the clock waits. */
  playback = new Playback(() => this.timerStore.resume());

  // --- State variables ---

  /** The card that is open. Changed by openCard, showBack and setChapter. */
  card: CardSource;
  /** How it is played: its chapter and the settings can change the mode it asks for */
  #boardMode: BoardModes = $derived.by(() => {
    const { rawPgn, boardMode, chapterIdx } = this.card;
    if (boardMode === 'Viewer') return 'Viewer';
    if (opensEngineCard(rawPgn, chapterIdx)) return 'AI';
    return boardMode === 'Puzzle' && this.getUserConfig.playBothSides ? 'Study' : boardMode;
  });

  /**
   * Time left (ms) when the timed puzzle on this card ended: kept on the front once the clock
   * stops, and carried to the back side. null when the puzzle isn't timed or hasn't ended.
   */
  finishedClock = $state<number | null>(null);
  /** Set while the open chapter's starting position is being edited on the board */
  boardEditor = $state.raw<BoardEditor | null>(null);
  /**
   * The open chapter's PGN has a mistake in it, so the board can't show it. Its text is left alone:
   * saving what is on the board would lose it.
   */
  isUnreadable = $state(false);
  rootGame = $state<CustomPgnGame | undefined>(undefined);
  // Core tracker for board and PGN updates
  pgnPath: PgnPath;
  puzzleScore: PuzzleScored;
  /** Wrong moves in this attempt at the puzzle, and how many of them on the current move */
  mistakes = $state(0);
  mistakesOnMove = $state(0);
  // Call PromotePopup
  pendingPromotion = $state<{ from: Square; to: Square } | null>(null);
  parseError = $state<string | null>(null);
  wrongMove = $state<{ from: Square; to: Square } | null>(null);
  activeContextMenu = $state<{ path: PgnPath; x: number; y: number } | null>(null);

  // --- Private State ---
  #orientationOverride = $state(false);
  // PGN editor only: the side the open chapter is shown from. A chapter first opens facing
  // the side to move at the position it opens on; after that it keeps whatever it was last
  // showing (manual flips included), which is kept with the chapter.
  #editorOrientation = $state<CgColor>('white');
  #viewOnly = $state(false);
  #trackedPathKey: string | undefined;
  #moveMap = new SvelteMap<string, CustomPgnMove>();
  /** The mode everything was last set up for, see #enterMode */
  #enteredMode: BoardModes | undefined;
  #getConfig: () => UserConfigOpts;

  #storage: GameStorage;

  constructor(
    card: CardSource,
    getConfig: () => UserConfigOpts,
    getPersist: () => boolean,
    engineStore: EngineStore,
    timerStore: TimerStore,
  ) {
    this.card = $state.raw(card);
    this.#getConfig = getConfig;

    this.engineStore = engineStore;
    this.timerStore = timerStore;

    // --- Stored States ---
    this.#storage = new GameStorage(getPersist());
    if (this.boardMode !== 'Viewer') this.#storage.clearGame();
    this.pgnPath = $state(this.#storage.storedPath);
    this.puzzleScore = $state<PuzzleScored | null>(this.#storage.puzzleScore);

    // A timed puzzle's clock, once stopped for good, is kept for the player bar and the back side
    this.timerStore.onFinish = (remainingMs) => {
      if (!isPuzzleMode(this.boardMode)) return;
      this.finishedClock = remainingMs;
      this.#storage.set('chess_clock', String(Math.round(remainingMs)));
    };
    this.timerStore.onTimeOut = () => {
      this.scorePuzzle();
      if (this.getUserConfig.timerAdvance) showViewer();
    };

    this.#enterMode(); // the card itself is opened once there is a board, see loadCgInstance

    // "Play both sides" can be switched while a puzzle is open: start it again the other way
    $effect(() => {
      const mode = this.boardMode;
      if (mode !== this.#enteredMode) untrack(() => this.openCard(this.card));
    });

    // Move effects
    $effect(() => {
      if (!this.cg) return;
      const path = this.currentPathKey;
      if (path === this.#trackedPathKey) return;
      const change = this.pieces.follow(this.fen, this.currentMove);
      if (change === 'forward') moveAudio(this.currentMove!);
      else if (change !== 'same') playSound('move');
      this.#trackedPathKey = path;

      const newMove = this.currentMove;

      // Log PgnPath
      const logPgnPath = this.boardMode !== 'Viewer' && this.getUserConfig.storePgnPath;
      logPgnPath && this.#storage.set('chess_pgnPath', `${newMove?.pgnPath}`);

      this.analysePosition();

      this.mistakesOnMove = 0;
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
    return this.#boardMode;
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
    if (!isPuzzleMode(this.boardMode) || !this.currentPathKey) return false;
    if (!this.hasNext) return true;

    return false;
  }

  // caches the string key (prevents repeated .join() calls)
  get currentPathKey() {
    return this.pgnPath.join(',');
  }

  // caches the Map lookup
  get currentMove() {
    return this.#moveMap.get(this.currentPathKey) || null;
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
    if (this.isPgnEditor && (this.isEngineCard || this.isUnreadable)) return true;
    if (this.batch.job === 'tree') return true;
    return this.isPuzzleComplete || this.isCheckmate || this.isStalemate || this.#viewOnly;
  }

  /** True in the card creation / editing window, false in review */
  get isPgnEditor(): boolean {
    return isEditorPage();
  }

  /** True when the open chapter is marked to be played against the engine */
  get isEngineCard(): boolean {
    return String(this.rootGame?.tags?.[ENGINE_CARD_TAG]) === 'true';
  }

  /** Whether the open chapter can be made an engine card or have its position edited */
  get canSetUpChapter(): boolean {
    if (!this.isPgnEditor || this.boardMode !== 'Viewer' || this.isUnreadable) return false;
    return this.rootGame?.moves.length === 0;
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
    if (this.isPgnEditor) {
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

    const puzzleMode = isPuzzleMode(this.boardMode);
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

    this.snapBoard();
    this.analysePosition();
  }

  #setStartFen(fen: string) {
    if (!this.rootGame) return;
    const tags = (this.rootGame.tags ??= {});
    if (fen === DEFAULT_POSITION) {
      delete tags.FEN;
      delete tags.SetUp;
    } else {
      tags.SetUp = '1';
      tags.FEN = fen;
    }
    if (enginePositionProblem(fen)) delete tags[ENGINE_CARD_TAG];

    // The sidebar goes by the chapter's text: its thumbnail, and whether the position is legal
    this.chapters.updateActive({ pgn: this.exportCurrentPgn()!, fen, lastMove: [] });
  }

  // --- Opening cards ---

  /** Shows the card Anki has put on the page: a new one, or the back of the one that is open */
  showCard(card: CardSource & { isAnswerSide: boolean }) {
    // Not the back of this card: Anki can show a back without its front, e.g. in a preview
    const isOther = card.rawPgn !== this.card.rawPgn;

    if (!card.isAnswerSide || isOther) this.openCard(card);
    else if (this.boardMode === 'Viewer') this.setChapter(card.chapterIdx); // the back again
    else if (card.chapterIdx !== this.card.chapterIdx) this.openCard(card);
    else this.showBack();
  }

  /** Opens a card from its beginning. Nothing of what was open before is kept. */
  openCard(card: CardSource) {
    this.card = card;
    this.#resetGameState();
    this.#storage.clearGame();
    this.pgnPath = [];
    this.puzzleScore = null;
    this.#enterMode();
    this.chapters.load(card.rawPgn, card.chapterIdx);
  }

  /** Turns the card to its back, where the game goes on from how the front was left */
  showBack() {
    this.card = { ...this.card, boardMode: 'Viewer' };
    this.#resetGameState();
    this.#enterMode();
    this.snapBoard(); // the front may have been left half way through a wrong move
    this.#trackedPathKey = this.currentPathKey;
  }

  /** Puts right which of its chapters the card is about. On the back, edits are kept. */
  setChapter(chapterIdx: number) {
    if (chapterIdx === this.card.chapterIdx) return;
    const card = { ...this.card, chapterIdx };
    if (this.boardMode !== 'Viewer') return this.openCard(card);
    this.card = card;
    this.chapters.open(chapterIdx);
  }

  /** Replaces everything with a PGN */
  loadPgn(rawPgn: string) {
    this.openCard({ ...this.card, rawPgn, chapterIdx: 0 });
  }

  setMode(boardMode: BoardModes) {
    if (boardMode === this.boardMode) return;
    if (boardMode === 'Viewer') this.showBack();
    else this.openCard({ ...this.card, boardMode, chapterIdx: this.chapters.activeIndex });
  }

  /** Puts a chapter on the board. For Chapters, which decides which one. */
  showChapter(chapter: PlaylistItem, path: PgnPath) {
    // These were about the game that is being left
    this.pendingPromotion = null;
    this.wrongMove = null;
    this.closeContextMenu();

    this.#loadGame(chapter);
    this.pgnPath = this.#moveMap.has(path.join(',')) ? [...path] : [];
    this.#trackedPathKey = this.currentPathKey; // it goes on the board at once, without a sound
    this.#runPostLoadScripts(chapter);
    this.analysePosition();
  }

  /** The chapter as it is on the board now. Null when that says nothing about its text. */
  readBoard(): Partial<PlaylistItem> | null {
    if (!this.rootGame || this.isUnreadable) return null;
    this.finishBoardEdit(true); // a position still being set up is kept, like any other edit

    const { currentMove } = this;
    const uci = currentMove?.historyUci.split(' ').at(-1) ?? '';
    return {
      pgn: this.exportCurrentPgn()!,
      curPath: $state.snapshot(this.pgnPath),
      orientation: this.orientation,
      // For its thumbnail. At the start it keeps the last position that was looked at.
      ...(currentMove && {
        fen: this.fen,
        lastMove: uci === NULL_UCI ? [] : [uci.slice(0, 2), uci.slice(2, 4)],
      }),
    };
  }

  /** Gets everything except the game itself ready for the mode the card is now in */
  #enterMode() {
    const mode = this.boardMode;
    this.#enteredMode = mode;
    this.engineStore.reset();
    this.timerStore.reset();
    // The back side shows where the front's clock stopped; a new puzzle starts without one
    this.finishedClock = mode === 'Viewer' ? this.#storage.finishedClock : null;

    if (mode === 'Viewer') {
      if (!this.getUserConfig.storePgnPath) this.pgnPath = [];
      if (this.isPgnEditor && getPgnTagValue(this.card.rawPgn, '_Flip')) {
        this.pgnPath = [0];
        this.#storage.set('chess_flipPgnBool', 'true');
      }
      return;
    }

    this.pgnPath = [];
    this.puzzleScore = null;
    // The side to move belongs to the opponent, who plays first: the puzzle, or the engine
    const shouldFlip = mode !== 'Study' && this.getUserConfig.flipPgn;
    this.#storage.set('chess_flipPgnBool', `${shouldFlip}`);
    if (isPuzzleMode(mode) && this.getUserConfig.randomOrientation) {
      this.#storage.set('chess_randOrientBool', `${!Math.round(Math.random())}`);
    }
  }

  /** Parses a chapter and adds what the template keeps on each move */
  #loadGame(chapter: PlaylistItem) {
    const rawPGN = chapter.pgn;
    // Its text was then written from the board, so it is just as it was shown
    const wasOpen = !!chapter.orientation;
    this.isUnreadable = false;

    this.boardEditor = null;
    const parsedData = parsePGN(rawPGN);

    const parsedPgn = parsedData.parsedPgn;
    // An engine card has no moves of its own. Opened from review in the editor, it comes with
    // the game just played, which isn't part of the card.
    const engineCard = String(parsedPgn.tags?.[ENGINE_CARD_TAG]) === 'true';
    if (engineCard && (this.isPgnEditor || this.boardMode !== 'Viewer')) parsedPgn.moves = [];
    const parsedFen = parsedPgn?.tags?.FEN ?? DEFAULT_POSITION;

    this.parseError = parsedData.error || null;
    this.isUnreadable = !!this.parseError;

    // In the editor a manual flip belongs to the chapter it was made on (see #orientChapter)
    if (this.isPgnEditor) this.#orientationOverride = false;

    let mirrorState = 'original';
    if (this.getUserConfig.mirror && this.boardMode !== 'Viewer') {
      mirrorState = assignMirrorState(parsedFen);
      // Tests pick the state; positions that can't be mirrored still stay as they are
      const forced = import.meta.env.DEV && (window as any).DEV_OVERRIDES?.mirrorState;
      if (forced && !parsedFen.split(' ')[2].match(/[KQkq]/)) mirrorState = forced;
      this.#storage.set('chess_mirrorState', `${mirrorState}`);
    }
    if (!wasOpen) mirrorPGN(parsedPgn, this.#storage.mirrorState);

    // --- Restore custom moves from session storage if available ---
    const storedMovesStr = wasOpen ? null : this.#storage.get('chess_rootMoves');
    // Only restore moves saved from this same chapter (legacy untagged arrays are accepted as-is)
    let storedMoves: CustomPgnMove[] | null = null;
    if (storedMovesStr) {
      try {
        const stored = JSON.parse(storedMovesStr);
        if (Array.isArray(stored)) storedMoves = stored;
        else if (stored?.chapter === this.chapters.activeIndex) storedMoves = stored.moves;
      } catch (e) {
        console.warn('Failed to parse stored moves', e);
      }
    }
    if (storedMoves) {
      try {
        parsedPgn.moves = storedMoves;
        this.rootGame = parsedPgn;
        this.#moveMap.clear();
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

      this.isUnreadable = true;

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
  #orientChapter(chapter: PlaylistItem) {
    this.#editorOrientation = chapter.orientation ?? (this.turn === 'w' ? 'white' : 'black');
  }

  #runPostLoadScripts(chapter: PlaylistItem) {
    this.#orientChapter(chapter);
    // Load position with no animations
    this.snapBoard();

    // Autorun scripts when new game instance has finished loading
    if (isPuzzleMode(this.boardMode)) {
      this.timerStore.start();
      this.timerStore.pause();
    }

    const isStartOfFlippedPuzzle =
      this.boardMode === 'Puzzle' && this.getUserConfig.flipPgn && this.hasNext;
    if (isStartOfFlippedPuzzle) {
      // Only play if we are at the very start of the puzzle
      if (!this.currentPathKey) {
        this.playback.next(400, () => playOpponentMove(this));
      }
    } else if (isPuzzleMode(this.boardMode)) {
      setTrackedTimeout(() => {
        if (!this.playback.isPlaying) this.timerStore.resume();
      }, 200);
    } else if (this.boardMode === 'AI') {
      startAiGame(this);
    }
  }

  /** Puts the open position on the board at once */
  snapBoard() {
    this.pieces.snapTo(this.fen, this.currentMove);
  }

  /** Slides the pieces to the open position */
  slideBoard() {
    this.pieces.slideTo(this.fen, this.currentMove);
  }

  /** Undoes a move made on the board that isn't going to be played */
  takeBackOnBoard() {
    this.slideBoard();
    this.cg?.set(this.boardConfig); // Chessground has passed the turn already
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
    this.mistakes = 0;
    this.mistakesOnMove = 0;
    this.selectedBeforeClick = undefined;
    this.pendingPromotion = null;
    this.wrongMove = null;
    this.#viewOnly = false;
    this.engineStore.turnOff();
    destroyTimeouts();
    this.playback.stop();
  }

  // --- Storage Helpers ---
  saveMovesToStorage() {
    if (!this.rootGame?.moves) return;
    // Tag with the chapter so these moves are never restored into a different chapter
    this.#storage.set(
      'chess_rootMoves',
      JSON.stringify({ chapter: this.chapters.activeIndex, moves: $state.snapshot(this.rootGame!.moves) }),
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
    if (this.boardMode !== 'Viewer' && this.hasPrev) playSound('move');
    this.pgnPath = [];
    if (this.boardMode !== 'Viewer') {
      this.finishedClock = null;
      this.#storage.set('chess_clock', '');
      this.timerStore.reset();
      this.#resetGameState();
      this.#runPostLoadScripts(this.chapters.active!);
    }
  }

  viewSolution() {
    this.interruptPlayback();
    this.pendingPromotion = null;
    this.failPuzzle();
    this.timerStore.stop();
    this.#viewOnly = true;

    const playNext = () => {
      if (!this.hasNext) return;
      this.next();
      this.playback.next(this.aiDelayTime, playNext);
    };

    playNext();
  }

  /** Stops moves that are playing themselves, with the board back on the open position */
  interruptPlayback() {
    if (!this.playback.isPlaying) return;
    this.playback.stop();
    this.wrongMove = null;
    this.snapBoard();
  }

  // --- Scoring ---

  /** Call when something happens that can settle the score: a mistake, time out, the last move */
  scorePuzzle() {
    if (!isPuzzleMode(this.boardMode)) return;
    const attempt = {
      solved: this.isPuzzleComplete,
      mistakes: this.mistakes,
      mistakesOnMove: this.mistakesOnMove,
      outOfTime: this.timerStore.isOutOfTime,
    };
    this.#keepScore(scorePuzzle(attempt, this.getUserConfig));
  }

  failPuzzle() {
    this.#keepScore('fail');
  }

  /** A puzzle is scored once: trying it again doesn't change the score */
  #keepScore(score: PuzzleScored) {
    if (!score || this.puzzleScore) return;
    this.puzzleScore = score;
    this.#storage.set('chess_puzzle_score', score); // for the back side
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
    this.chapters.load(this.card.rawPgn, this.card.chapterIdx);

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
    const newPath = this.#insertMove(move, this.pgnPath);

    if (isPuzzleMode(this.boardMode)) {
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

  /** Adds a move after another without going to it. One that is there already is left as it is. */
  addToTree(move: Move, after: PgnPath): CustomPgnMove {
    const nextPath = after.length ? after.with(-1, (after.at(-1) as number) + 1) : [0];
    const next = this.getMoveByPath(nextPath);
    const known = [next, ...(next?.variations ?? []).map((line) => line[0])];
    return (
      known.find((m) => m?.san === move.san) ?? this.getMoveByPath(this.#insertMove(move, after))!
    );
  }

  #insertMove(move: Move, after: PgnPath): PgnPath {
    const chess = this.newChess(move.after);
    return addMoveToPgn(move, after, this.#moveMap, this.rootGame!.moves, chess);
  }

  exportCurrentPgn(mirror = 'original'): string | null {
    if (!this.rootGame?.moves) return null;
    // const game = $state.snapshot(this.rootGame);
    const game = $state.snapshot(this.rootGame);
    if (mirror !== 'original' && mirror !== this.#storage.mirrorState) mirrorPGN(game, 'original');

    saveEvals(game, this.startFen, this.engineStore);
    return buildPgn(game);
  }

  exportMovePgn(path: PgnPath): string | null {
    const move = this.getMoveByPath(path);
    if (!this.rootGame || !move) return null;

    return buildMovePgn(this.rootGame, move);
  }

  // --- Engine ---

  /** The position on the board, as the engine is given it */
  get enginePosition(): EnginePosition {
    return {
      fen: this.fen,
      startFen: this.startFen,
      uciMoves: this.currentMove?.historyUci ?? '',
    };
  }

  /** False on an illegal position, which the engine can't be given, and without the real game */
  get canAnalyse() {
    return !this.isUnreadable && isEnginePosition(this.startFen) && isEnginePosition(this.fen);
  }

  /** Points live analysis at the position on the board, if the engine is on */
  analysePosition() {
    if (this.boardMode === 'Viewer') this.engineStore.analyse(this.enginePosition);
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
  /** Works out again what each move holds about its place in the tree, after changing the tree */
  recalculateTree() {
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
    if (nextPath) this.pgnPath = nextPath;
    this.recalculateTree();
    if (nextPath) this.snapBoard();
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
    this.recalculateTree();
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

    this.recalculateTree();
  }

  setPendingPromotion(from: Square, to: Square) {
    this.pendingPromotion = { from, to };
    this.pieces.preview(from, to);
    this.timerStore.pause();
  }

  cancelPromotion() {
    this.pendingPromotion = null;
    this.timerStore.resume();
    this.takeBackOnBoard();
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
  }
}
