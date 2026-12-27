import { Chess, SQUARES, type Color, type PieceSymbol } from 'chess.js';

/*
 * Studies use positions that can't occur in a game: no kings, several of them, pawns on the
 * first or last row. chess.js rejects those, so positions are opened through openPosition.
 * They are for reading only: a flashcard and the engine need a legal position.
 */

/** Why chess.js rejects a position, or null when it is legal */
export function illegalReason(fen: string): string | null {
  try {
    new Chess(fen);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Invalid position';
  }
}

export const isLegalPosition = (fen: string) => illegalReason(fen) === null;

/** Stockfish can crash when a king is missing, or can be captured on the next move */
export function isEnginePosition(fen: string): boolean {
  if (!isLegalPosition(fen)) return false;
  const chess = new Chess(fen);
  const turn = chess.turn();
  const [king] = chess.findPiece({ type: 'k', color: turn === 'w' ? 'b' : 'w' });
  return !chess.isAttacked(king, turn);
}

/** Why a position can't be played against the engine, or null when it can */
export function enginePositionProblem(fen: string): string | null {
  if (!isLegalPosition(fen)) return "An illegal position can't be an engine card.";
  if (!isEnginePosition(fen)) return 'The side to move could take the king.';
  if (new Chess(fen).isGameOver()) return 'The game is already over in this position.';
  return null;
}

/** The pieces of a FEN by square, or null when it doesn't describe a board */
function readPieces(placement: string): Map<string, string> | null {
  const rows = placement.split('/');
  if (rows.length !== 8) return null;
  const pieces = new Map<string, string>();
  for (const [r, row] of rows.entries()) {
    if (!/^[pnbrqkPNBRQK1-8]+$/.test(row) || /\d\d/.test(row)) return null;
    let file = 0;
    for (const char of row) {
      if (/\d/.test(char)) file += Number(char);
      else pieces.set(`${'abcdefgh'[file++]}${8 - r}`, char);
    }
    if (file !== 8) return null;
  }
  return pieces;
}

// Where the king and rook must stand for each castling right
const CASTLING_HOMES: Record<string, [string, string]> = {
  K: ['e1K', 'h1R'],
  Q: ['e1K', 'a1R'],
  k: ['e8k', 'h8r'],
  q: ['e8k', 'a8r'],
};

/** The wanted castling rights that the pieces allow, in FEN order ('' when there are none) */
export function castlingRights(placement: string, wanted: string): string {
  const pieces = readPieces(placement);
  return Object.entries(CASTLING_HOMES)
    .filter(([right]) => wanted.includes(right))
    .filter(([, homes]) => homes.every((home) => pieces?.get(home.slice(0, 2)) === home[2]))
    .map(([right]) => right)
    .join('');
}

/** Opens a position, illegal ones included. Throws when the FEN can't be read at all. */
export function openPosition(fen?: string): Chess {
  const reason = fen === undefined ? null : illegalReason(fen);
  if (fen === undefined || !reason) return new Chess(fen);

  const [placement, turn, castling = '-', ep = '-', half = '0', full = '1'] = fen.trim().split(/\s+/);
  const pieces = readPieces(placement);
  const readable =
    pieces &&
    /^[wb]$/.test(turn) &&
    /^[KQkq-]+$/.test(castling) &&
    /^(-|[a-h][36])$/.test(ep) &&
    /^\d+$/.test(half) &&
    /^[1-9]\d*$/.test(full);
  if (!readable) throw new Error(reason);

  // chess.js would castle with a king or rook that isn't there
  const rights = castlingRights(placement, castling);
  const epOk = ep[1] === (turn === 'w' ? '6' : '3');

  const chess = new Chess(
    `${placement} ${turn} ${rights || '-'} ${epOk ? ep : '-'} ${half} ${full}`,
    { skipValidation: true },
  );

  // chess.js leaves out any king after a side's first one; put those on the board directly.
  // Its board is 16 squares wide, of which the first 8 are used.
  for (const [square, char] of pieces) {
    const index = SQUARES.indexOf(square as (typeof SQUARES)[number]);
    if (chess.get(SQUARES[index])) continue;
    const piece: { type: PieceSymbol; color: Color } = {
      type: char.toLowerCase() as PieceSymbol,
      color: char === char.toLowerCase() ? 'b' : 'w',
    };
    (chess as any)._set((index >> 3) * 16 + (index & 7), piece);
  }

  // It would push a pawn that is already on the last row off the board, and crash on it:
  // block the squares beyond both edges, which nothing else looks at
  const board = (chess as any)._board;
  for (let file = 0; file < 8; file++) board[file - 16] = board[file + 128] = { type: 'p', color: 'w' };
  return chess;
}
