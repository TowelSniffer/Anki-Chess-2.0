import type { Key, Color as CgColor } from '@lichess-org/chessground/types';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Square } from 'chess.js';
import type { GameStore } from '$stores/gameStore.svelte';
import type { BoardEditor } from '$stores/boardEditor.svelte';
import type { CustomShape } from '$Types/ChessStructs';
import { isPromotion } from '$features/chessJs/chessFunctions';
import { stringifyShapes } from '$features/board/arrows';
import { moveForClick } from '$features/board/clickMove';
import { handleUserMove } from '$features/chessJs/puzzleLogic';
import { navigateNextMove } from '$features/pgn/pgnNavigate';
import { NULL_MOVE } from '$features/pgn/pgnParsing';

// --- Logic Handlers ---

/**
 * A square was clicked, tapped, or a drag started on it. Plays the move a single click stands
 * for, if any: a move by the selected piece goes through handleAfter.
 */
function handleSelect(square: Square, store: GameStore) {
  if (store.playback.isPlaying) return;

  // prevent out of turn moves in Puzzle mode
  const isPlayerOnly = /^(Puzzle|AI)$/.test(store.boardMode);
  if (isPlayerOnly && store.turn !== store.playerColor[0]) return;

  const isViewer = store.boardMode === 'Viewer';
  const move = moveForClick({
    fen: store.fen,
    square,
    selected: store.selectedBeforeClick,
    // Elsewhere they show moves that were or could have been played before, not the next ones
    arrows: isViewer ? store.systemShapes : [],
    mainMove: store.getMoveByPath(navigateNextMove(store.pgnPath))?.san,
    engineMove: isViewer ? store.engineStore.getBestMoveTo(store.fen, square) : undefined,
    singleClick: store.getUserConfig.singleClickMove,
  });
  if (move?.san) handleUserMove(store, move.san);
  else if (move) store.setPendingPromotion(move.from, move.to);
}

/** The user moved a piece on the board, by dragging it or by clicking it and then a square */
function handleAfter(from: Square, to: Square, store: GameStore) {
  // Moves are playing on the puzzle: put the piece back
  if (store.playback.isPlaying) store.takeBackOnBoard();
  else if (isPromotion(from, to, store.fen)) store.setPendingPromotion(from, to);
  else handleUserMove(store, { from, to });
}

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
        handleSelect(key as Square, store); // never 'a0', which is for pieces off the board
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
          handleAfter(orig as Square, dest as Square, store);
        },
      },
    },
  };
}
