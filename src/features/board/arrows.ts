import { isPuzzleMode } from '$features/chessJs/boardModes';
import { winChance } from '$features/pgn/evalText';
import type { Square } from 'chess.js';
import type {
  CustomShapeBrushes,
  CustomShape,
  CustomPgnMove,
  PgnPath,
  BoardModes
} from '$Types/ChessStructs';
import { isNagKey, nags, blunderNags} from '$features/pgn/nags';
import { navigateNextMove, navigatePrevMove } from '$features/pgn/pgnNavigate';
import { NULL_MOVE } from '$features/pgn/pgnParsing';
import { areMovesEqual } from '$features/chessJs/chessFunctions'

export type PgnShapes = {
  colorArrows?: string[];
  colorFields?: string[];
};

// enum defs for clearer function instructions
export enum ShapeFilter {
  All = 'All',
  Stockfish = 'Stockfish',
  PGN = 'PGN',
  Drawn = 'Drawn',
}

/** Which arrow a click takes when several end on one square, first choice first */
export const shapePriority: CustomShapeBrushes[] = [
  'mainLine',
  'goodLine',
  'altLine',
  'inacLine',
  'blunderLine',
  'stockfish',
  'stockfishAlt',
];

// Map PGN single-char codes to Chessground brush names
const PGN_BRUSHES: Record<string, string> = {
  G: 'green',
  R: 'red',
  Y: 'yellow',
  B: 'blue',
};

// Reverse map Chessground brush names back to PGN single-char codes
const BRUSH_TO_PGN: Record<string, string> = {
  green: 'G',
  red: 'R',
  yellow: 'Y',
  blue: 'B',
};

/**
 * Parses [%cal G...] arrows into DrawShape objects
 * Input example: ["Ge2e4", "Re1h5"]
 */
export function parseCal(arrows?: string[]): CustomShape[] {
  if(!arrows) return [];
  return arrows.map((str) => ({
    orig: str.slice(1, 3) as Square, // e.g. 'e2'
    dest: str.slice(3, 5) as Square, // e.g. 'e4'
    brush: PGN_BRUSHES[str[0]] || 'green',
  }));
}

/**
 * Parses [%csl G...] squares into DrawShape objects (circles)
 * Input example: ["Ge4", "Rd5"]
 */
export function parseCsl(squares?: string[]): CustomShape[] {
  if(!squares) return [];
  return squares.map((str) => ({
    orig: str.slice(1, 3) as Square, // e.g. 'e4'
    // dest is undefined for circles/highlights in Chessground
    brush: PGN_BRUSHES[str[0]] || 'green',
  }));
}

/**
 * Reverses shapes back into [%csl] and [%cal] string arrays
 */
export function stringifyShapes(shapes: CustomShape[]): PgnShapes {
  const colorFields: string[] = [];
  const colorArrows: string[] = [];

  for (const shape of shapes) {
    // Default to 'G' if brush is undefined or custom
    const colorCode = shape.brush ? (BRUSH_TO_PGN[shape.brush] || 'G') : 'G';

    if (shape.dest) {
      colorArrows.push(`${colorCode}${shape.orig}${shape.dest}`);
    } else {
      colorFields.push(`${colorCode}${shape.orig}`);
    }
  }

  return {
    colorFields: colorFields.length > 0 ? colorFields : undefined,
    colorArrows: colorArrows.length > 0 ? colorArrows : undefined
  };
}

// helper to create a single shape object
function createShape(
  move: CustomPgnMove,
  brush: CustomShapeBrushes | undefined,
  boardMode: BoardModes
): CustomShape {
  let customSvg: { html: string; center: 'dest' } | undefined;

  // logic for NAG icons (Blunders, etc)
  if (move.nag) {
    const foundNagKey = move.nag.find(isNagKey);
    // Assuming nags is a constant imported above
    if (foundNagKey && nags[foundNagKey][2]) {
      const imgHtml = `<image href="${nags[foundNagKey][2]}" width="50%" height="50%" />`;
      customSvg = { html: imgHtml, center: 'dest' };
    }
  }
  let label = undefined;

  if (boardMode === 'Viewer') {
    const evalNum = Number(move.commentDiag?.eval);
    const mateEval = move.commentDiag?.eval?.[0] === '#';
    const fill = '#242424'

    if (mateEval || move.isCheckmate) {
      const mateTxt = move.isCheckmate
        ? move.turn === 'b' ? '-1' : "+1"
        : (move.commentDiag?.eval ?? '').replace(/^./, "");
      const mateNum = parseFloat(mateTxt);
      const mateColour = mateNum < 0 ? '-' : '+'
      const text = Math.abs(mateNum);
      label = {
        text: `#${mateColour}${text}`,
        fill: fill,
      }
    } else if (move.commentDiag?.eval && !Number.isNaN(evalNum)) {
      const cp = evalNum * 100;
      label = {
        text: `${winChance(move.turn === 'w' ? cp : -cp).toFixed(0)}%`,
        fill: fill,
      }
    }
  }

  return {
    orig: brush ? move.from : move.to,
    dest: brush ? move.to : undefined,
    brush,
    label,
    san: move.san,
    customSvg,
    modifiers: {
      hilite: '#00000080',
    },
  };
}

function getNagType(nags: string[]): CustomShapeBrushes | null {
  const isBlunder = nags.some((n) => blunderNags.includes(n));
  const isBrilliant = nags.some((n) => n === '$3');
  const isInaccuracy = nags.some((n) => n === '$6');

  let brush: CustomShapeBrushes | null = null;
  if (isBlunder) {
    brush = 'blunderLine';
  } else if (isBrilliant) {
    brush = 'goodLine';
  } else if (isInaccuracy) {
    brush = 'inacLine';
  }
  return brush;
}

function getParentMove(path: PgnPath): PgnPath {
  const prevPath = navigatePrevMove(path);
  return navigateNextMove(prevPath);
}

/**
 * Calculates ONLY system arrows (Main Line, Variations, Stockfish)
 */
export function getSystemShapes(
  currentPath: PgnPath,
  moveMap: Map<string, CustomPgnMove>,
  boardMode: BoardModes,
): CustomShape[] {
  const shapes: CustomShape[] = [];
  const puzzleMode = isPuzzleMode(boardMode);

  const nextPath = boardMode === 'Viewer' ? navigateNextMove(currentPath) : currentPath;

  const nextMoveKey = boardMode === 'Viewer' ? nextPath.join(',') : getParentMove(nextPath).join(',');
  const mainMove = moveMap.get(nextMoveKey);
  if (!mainMove) return shapes;
  const currentMove = moveMap.get(currentPath.join(',')) ?? null

  // Variations (Alt Lines)
  if (mainMove.variations && mainMove.variations.length > 0) {
    mainMove.variations.forEach((variationLine) => {
      const varMove = variationLine[0];
      const nags = varMove.nag || [];

      const shouldPushAlt = !(puzzleMode && (areMovesEqual(varMove, currentMove) || varMove.nag.includes('$1001')))
      const brush = shouldPushAlt ? getNagType(nags) ?? 'altLine' : undefined;

      shapes.push(createShape(varMove, brush, boardMode));
    });
  }

  // Main Line
  const nags = mainMove.nag || [];

  const shouldPushMain = !(puzzleMode && areMovesEqual(mainMove, currentMove))
  const brush = shouldPushMain ? getNagType(nags) ?? 'mainLine' : undefined;

  shapes.push(
    createShape(mainMove, brush, boardMode),
  );

  // A null move has nowhere to point
  return shapes.filter((shape) => shape.san !== NULL_MOVE);
}
