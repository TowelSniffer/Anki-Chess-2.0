import type { Key } from '@lichess-org/chessground/types';
import type { Square } from 'chess.js';
import type { CustomShape, CustomShapeBrushes } from '$Types/ChessStructs';
import { openPosition } from '$features/chessJs/positions';

/** Which arrow a click takes when several end on one square, first choice first */
const shapePriority: CustomShapeBrushes[] = [
  'mainLine',
  'goodLine',
  'altLine',
  'inacLine',
  'blunderLine',
  'stockfish',
  'stockfishAlt',
];

export interface BoardClick {
  fen: string;
  square: Square;
  /** The square that was selected when the click began */
  selected?: Key;
  /** The arrows that can be clicked, on any square */
  arrows: CustomShape[];
  /** The next move in the PGN (SAN): its arrow goes before any other */
  mainMove?: string;
  /** The engine's best move to the square (SAN) */
  engineMove?: string;
  /** The single click option: play a move without an arrow too */
  singleClick: boolean;
}

export interface ClickedMove {
  from: Square;
  to: Square;
  /** Left out for a pawn that promotes: the user still has to pick the piece */
  san?: string;
}

/**
 * The move that a click on a square plays, or null if it plays none. In this order:
 *
 * 1. None when the selected piece can go there: Chessground makes that move, and it comes in
 *    as if the piece had been dragged (see handleAfter in cgInstance.ts).
 * 2. The move of an arrow that ends there.
 * 3. With single click on, the only move that ends there. Where that is a pawn promoting, the
 *    user picks the piece, whatever the engine thinks.
 * 4. With single click on, the engine's choice of several.
 */
export function moveForClick(click: BoardClick): ClickedMove | null {
  const moves = openPosition(click.fen)
    .moves({ verbose: true })
    .filter((move) => move.to === click.square);
  const find = (san?: string) => moves.find((move) => move.san === san) ?? null;

  if (moves.some((move) => move.from === click.selected)) return null;

  const arrowMove = find(sanOfArrow(click));
  if (arrowMove) return arrowMove;

  if (!click.singleClick || !moves.length) return null;
  const [move, ...others] = moves;
  if (!others.length) return move;
  // One piece has several moves to a square only when it is a pawn promoting
  if (others.every(({ from }) => from === move.from)) return { from: move.from, to: move.to };
  return find(click.engineMove);
}

/** The move of the arrow to the square, the most important one when there are several */
function sanOfArrow({ arrows, square, mainMove, engineMove }: BoardClick): string | undefined {
  const toSquare = arrows.filter((arrow) => arrow.dest === square && arrow.san);
  const arrow =
    // Also when it is coloured as a blunder or a good move
    toSquare.find((arrow) => arrow.san === mainMove) ??
    shapePriority
      .map((brush) => toSquare.find((arrow) => arrow.brush === brush))
      .find((arrow) => arrow);

  // Several engine arrows can end on one square, and they aren't in order
  const isEngineArrow = arrow?.brush?.startsWith('stockfish');
  return (isEngineArrow && engineMove) || arrow?.san;
}
