import type { Key, Color as CgColor } from '@lichess-org/chessground/types';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Square } from 'chess.js';
import type { GameStore } from '$stores/gameStore.svelte';
import type { BoardEditor } from '$stores/boardEditor.svelte';
import type { CustomShape } from '$Types/ChessStructs';
import { getLegalMove, isPromotion } from '$features/chessJs/chessFunctions';
import { shapePriority, stringifyShapes } from '$features/board/arrows';
import { handleUserMove } from '$features/chessJs/puzzleLogic';
import { navigateNextMove } from '$features/pgn/pgnNavigate';
import { NULL_MOVE } from '$features/pgn/pgnParsing';

// --- Logic Handlers ---

/**
 * Handles the 'select' event (Clicking a square).
 * Used for:
 * 1. Smart Moves (Clicking an arrow destination)
 * 2. Manual Click-to-Move handling (if needed)
 */
function handleSelect(key: Key, store: GameStore) {
  store.cgDrag = store.cg?.state.draggable.current;
  if (store.playback.isPlaying) return;
  // type assertion as clicked square cannot be 'a0'
  const orig = store.cgSelected; // Logged synchronously in ChessgroundBoard.svelte
  const dest = key as Square; // This will be a delayed asynchronous result (Chessground)

  // prevent out of turn moves in Puzzle mode
  const isNotPuzzleTurn =
    /^(Puzzle|AI)$/.test(store.boardMode) && store.turn !== store.playerColor[0];
  if (isNotPuzzleTurn) return;

  // A. Check for Promotion via Click-to-Move (Piece already selected -> Click destination)
  const isPromote = orig && dest && isPromotion(orig as Square, dest, store.fen);
  const legalMoveCheck =
    orig && dest && getLegalMove({ from: orig as Square, to: dest }, store.fen);
  if (legalMoveCheck || isPromote) {
    /**
     * Checks if user makes a standard click to move
     * NOTE: we defer to default click to move here as move: event will be called after select event
     */
    return;
  }

  // B. Smart Arrow / PGN Moves (Viewer Mode)
  // Check if we clicked a destination square that has a high-priority arrow pointing to it
  let moveCheck = null;
  const tempChess = store.newChess(store.fen);
  let matchingArrow: CustomShape | undefined;
  const engineMove =
    store.boardMode === 'Viewer' ? store.engineStore.getBestMoveTo(store.fen, dest) : undefined;
  if (store.boardMode === 'Viewer') {
    const arrows = store.systemShapes.filter((s) => s.dest === dest);
    // The main line first, also when its arrow is coloured as a blunder or a good move
    const mainMove = store.getMoveByPath(navigateNextMove(store.pgnPath));
    matchingArrow = arrows.find((s) => s.san === mainMove?.san);
    for (const brushType of shapePriority) {
      if (matchingArrow) break;
      matchingArrow = arrows.find((s) => s.brush === brushType);
    }

    if (matchingArrow) {
      // Case 1: Clicked an Arrow -> Play that move
      // (several engine arrows can end on one square: take its best move there)
      const isEngineArrow = /^stockfish/.test(matchingArrow.brush ?? '');
      const san = (isEngineArrow && engineMove) || matchingArrow.san;
      if (san) moveCheck = tempChess.move(san);
    }
  }

  if (!moveCheck && store.getUserConfig.singleClickMove) {
    // Case 2: Clicked a square with only ONE legal move reaching it (Ambiguity check)
    // useful for rapid clicking in viewer
    const allMoves = tempChess.moves({ verbose: true });
    const movesToSquare = allMoves.filter((move) => move.to === key);
    if (movesToSquare.length === 1) {
      moveCheck = movesToSquare[0];
    } else if (engineMove) {
      // Several can, and the engine ranks them (Lc0 looks at every move, with few arrows)
      moveCheck = tempChess.move(engineMove);
    }
  }
  if (moveCheck) {
    const moveSan = moveCheck.promotion ? moveCheck.san : undefined;
    handleUserMove(store, moveCheck.from, moveCheck.to, moveSan);
  }
}

function handleAfter(orig: Key, dest: Key, store: GameStore) {
  const from = orig as Square;
  const to = dest as Square;
  const cgDrag = store.cgDrag;
  store.cgDrag = undefined;

  // Moves are playing on the puzzle: put the piece back
  if (store.playback.isPlaying) {
    store.customAnimation({ preFen: store.fen, animate: false });
    store.cg?.set(store.boardConfig); // Chessground has passed the turn already
    return;
  }

  const promoteCheck = isPromotion(from, to, store.fen);
  if (promoteCheck) {
    store.setPendingPromotion(from, to);
    return;
  }

  if (!cgDrag) {
    // click to move
    store.customAnimation({ preFen: store.fen, animate: false });
  }

  const moveCheck = from && to && getLegalMove({ from: from as Square, to: to }, store.fen);
  moveCheck && handleUserMove(store, from, to);
}

/**
 * Called when User manually moves a piece or when running cg.move
 */

function handleUserDraw(shapes: DrawShape[], store: GameStore) {
  // User-drawn shapes are always on real squares, so they satisfy CustomShape
  store.embedDrawnShapes(stringifyShapes(shapes as CustomShape[]));
}

// --- Configuration ---

const customBrushes = {
  stockfish: {
    key: 'stockfish',
    color: '#272727',
    opacity: 1,
  },
  stockfishAlt: {
    key: 'stockfishAlt',
    color: '#3d3d3d',
    opacity: 1,
  },
  mainLine: {
    key: 'mainLine',
    color: '#66AA66',
    opacity: 1,
    lineWidth: 8,
  },
  altLine: {
    key: 'altLine',
    color: '#66AAAA',
    opacity: 1,
    lineWidth: 8,
  },
  goodLine: {
    key: 'goodLine',
    color: 'var(--status-perfect)',
    opacity: 1,
    lineWidth: 8,
  },
  inacLine: {
    key: 'inacLine',
    color: 'var(--status-inac)',
    opacity: 1,
    lineWidth: 8,
  },
  blunderLine: {
    key: 'blunderLine',
    color: 'var(--status-fail)',
    opacity: 1,
    lineWidth: 8,
  },
  // default
  red: { key: 'red', opacity: 0.8 },
  green: { key: 'green', opacity: 0.8 },
  blue: { key: 'blue', opacity: 0.8 },
  yellow: { key: 'yellow', opacity: 0.8 },
};

/** The board while a position is being set up: any piece goes anywhere, or off the board */
function getEditorConfig(store: GameStore, editor: BoardEditor) {
  return {
    lastMove: undefined,
    check: false,
    orientation: store.orientation,
    viewOnly: false,
    coordinates: store.getUserConfig.showCoordinates,
    autoCastle: false,
    premovable: { enabled: false },
    animation: { enabled: false },
    draggable: { deleteOnDropOff: true },
    drawable: { enabled: false },
    events: { select: undefined, change: editor.syncFromBoard },
    movable: {
      free: true,
      showDests: false,
      color: 'both' as const,
      dests: undefined,
      events: { after: undefined },
    },
  };
}

// track existing custom animations
export function getCgConfig(store: GameStore) {
  /*
   * --- Reactive CG Config ---
   * Here we define a derived config to auto apply board updates with Svelte reactions.
   */
  if (store.boardEditor) return getEditorConfig(store, store.boardEditor);

  // For AI and Puzzle movable should be kept as player color

  /*
   * Here we compare newFen with current cg fen to check if fen need to be set.
   * Ie if we capture a piece with en passent, we need to apply fen after cg.move
   * to make sure the captured piece disappears.
   * Also controlling this is useful for custom Promotion animations
   */
  const fixedMovable = /^(Puzzle|AI)$/.test(store.boardMode);
  const movableColor = fixedMovable ? store.playerColor : store.turn === 'w' ? 'white' : 'black';

  // Custom Wrong Move highlight
  const customHighlight = new Map<Key, string>();
  if (store.wrongMove) {
    customHighlight.set(store.wrongMove.from, 'wrong-move');
    customHighlight.set(store.wrongMove.to, 'wrong-move');
  }

  return {
    lastMove:
      store.currentMove && store.currentMove.san !== NULL_MOVE
        ? [store.currentMove.from, store.currentMove.to]
        : undefined,
    check: store.inCheck,
    orientation: store.orientation,
    viewOnly: store.viewOnly,
    coordinates: store.getUserConfig.showCoordinates,
    turnColor: (store.turn === 'w' ? 'white' : 'black') as CgColor,
    // Undo what editing the board turns off (see getEditorConfig)
    autoCastle: true,
    draggable: { deleteOnDropOff: false },
    premovable: {
      enabled: true,
    },
    highlight: {
      check: true,
      currentMove: true,
      custom: customHighlight,
    },
    animation: {
      enabled: true,
      duration: store.getUserConfig.animationTime,
    },
    drawable: {
      enabled: true,
      eraseOnMovablePieceClick: false,
      brushes: customBrushes,
      onChange: (shapes: DrawShape[]) => {
        handleUserDraw(shapes, store);
      },
    },
    events: {
      select: (key: Key) => {
        handleSelect(key, store);
      },
      change: undefined,
    },
    movable: {
      free: false,
      showDests: store.getUserConfig.showDests,
      color: movableColor,
      dests: store.dests,
      events: {
        after: (orig: Key, dest: Key) => {
          handleAfter(orig, dest, store);
        },
      },
    },
  };
}
