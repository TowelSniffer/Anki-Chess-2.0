import { isEditorPage } from '$anki/pageData';
import type { Card } from '$anki/card';
import type { Color as CgColor, Key } from '@lichess-org/chessground/types';
import type { Api } from '@lichess-org/chessground/api';
import type { Square, Move, Color } from 'chess.js';
import type {
  CustomPgnMove,
  CustomShape,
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

import { mirrorPGN, assignMirrorState } from '$features/pgn/mirror';
import { GameStorage } from './GameStorage';
import { getCgConfig } from '$features/board/cgInstance';
import { buildPgn } from '$features/pgn/buildPgn';
import { NULL_UCI } from '$features/pgn/augmentPgn';
import { isPuzzleMode } from '$features/chessJs/boardModes';
import { Playback } from '$features/chessJs/playback';
import { playOpponentMove, startAiGame } from '$features/chessJs/puzzleLogic';
import { scorePuzzle } from '$features/chessJs/puzzleScore';
import { showViewer } from '$anki/actions';
import { navigateNextMove, navigatePrevMove } from '$features/pgn/pgnNavigate';
import { BoardPieces } from '$features/board/boardPieces';
import { enginePositionProblem, illegalReason, isEnginePosition, openPosition } from '$features/chessJs/positions';
import { Chapters } from './chapters.svelte';
import { MoveTree } from './moveTree.svelte';
import { BatchAnalysis } from '$features/engine/batchAnalysis.svelte';
import { saveEvals } from '$features/engine/moveEvals';
import { openingAt } from '$features/chessJs/openings';
import { BoardEditor } from '$stores/boardEditor.svelte';
import { getTurnFromFen, toDests } from '$features/chessJs/chessFunctions';
import { addNag, blunderNags } from '$features/pgn/nags';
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

  /** The moves of the open chapter */
  tree = new MoveTree();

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
  // Core tracker for board and PGN updates
  pgnPath: PgnPath;
  puzzleScore: PuzzleScored;
  /** Wrong moves in this attempt at the puzzle, and how many of them on the current move */
  mistakes = $state(0);
  mistakesOnMove = $state(0);
  /** Set to flash the board's border in a colour. The board clears it when the flash is over. */
  borderFlash = $state<PuzzleScored>(null);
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
      this.borderFlash = 'fail';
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
      if (this.isPuzzleComplete) this.borderFlash = this.puzzleScore;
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

  /** The open chapter: its tags, game comment and moves */
  get rootGame() {
    return this.tree.game;
  }

  get startFen() {
    return this.tree.startFen;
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

  get currentMove() {
    return this.tree.get(this.pgnPath);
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
      ...getSystemShapes(pgnPath, this.tree, this.boardMode),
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
    return this.tree.has(navigateNextMove(this.pgnPath));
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
    if (!this.currentMove) return openPosition(this.startFen).inCheck();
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

  /** The [%eval] written in the PGN for the open position */
  get savedEval() {
    const comment = this.currentMove ? this.currentMove.commentDiag : this.rootGame?.gameComment;
    return comment?.eval;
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
    this.pgnPath = this.tree.has(path) ? [...path] : [];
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
    const parsedFen: string = parsedPgn.tags?.FEN ?? DEFAULT_POSITION;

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
      parsedPgn.moves = storedMoves;
      this.tree.open(parsedPgn);
      return;
    }

    try {
      // An illegal position can be read through, but not practised
      const illegal = this.boardMode === 'Viewer' ? null : illegalReason(parsedFen);
      if (illegal) throw new Error(illegal);
      this.tree.load(parsedPgn);
    } catch (e) {
      console.warn(e);
      this.parseError =
        e instanceof Error ? e.message : 'An unknown error occurred applying moves.';
      this.isUnreadable = true;

      // Only what is said about the game can be shown
      const { FEN, SetUp, ...tags } = parsedPgn.tags ?? {};
      this.tree.open({ ...parsedPgn, tags, moves: [] });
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

  /**
   * Stores the shapes drawn on the board (arrows, highlighted squares) on the current move,
   * or on the game comment at the start position. Called whenever the user draws or erases,
   * so the position's shapes always match what is on the board. Like any other edit, this only
   * reaches the note when it is saved from the PGN editor.
   */
  embedDrawnShapes(drawnShapes: PgnShapes) {
    // Puzzle hints and the like are drawn for the user; only the viewer's shapes are theirs
    if (this.boardMode !== 'Viewer') return;

    this.tree.setShapes(this.pgnPath, drawnShapes);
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
    this.pgnPath = [...this.tree.lastOf(this.pgnPath)];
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

  /** Counts a move that fails or costs the user. isWrong: one they have to take back. */
  addMistake({ isWrong }: { isWrong: boolean }) {
    this.mistakes++;
    if (isWrong) this.mistakesOnMove++;
    this.borderFlash = 'fail';
  }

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
    return this.tree.get(path);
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
    const path = this.tree.add(move, this.pgnPath);

    if (isPuzzleMode(this.boardMode)) {
      addNag(this.tree.get(path)!, '$1001');
      this.saveMovesToStorage();
    } else {
      this.pgnPath = path;
    }
  }

  deleteMove(path: PgnPath) {
    this.#editTree(() => this.tree.remove(path, this.pgnPath));
  }

  promoteVariation(path: PgnPath) {
    this.#editTree(() => this.tree.promote(path, this.pgnPath));
  }

  makeMainline(path: PgnPath) {
    this.#editTree(() => this.tree.makeMainLine(path, this.pgnPath));
  }

  /** Keeps the board with the moves it shows. edit answers where the open one is afterwards. */
  #editTree(edit: () => PgnPath) {
    const { fen } = this;
    this.pgnPath = edit();
    if (this.fen !== fen) this.snapBoard(); // the open move was deleted
  }

  exportCurrentPgn(mirror = 'original'): string | null {
    if (!this.rootGame?.moves) return null;
    // const game = $state.snapshot(this.rootGame);
    const game = $state.snapshot(this.rootGame);
    if (mirror !== 'original' && mirror !== this.#storage.mirrorState) mirrorPGN(game, 'original');

    saveEvals(game, this.startFen, this.engineStore);
    return buildPgn(game);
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

  destroy() {
    this.#resetGameState();
    this.tree.close();
    this.cg?.destroy();
    this.cg = undefined;
  }
}
