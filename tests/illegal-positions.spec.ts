import { test, expect } from '@playwright/test';
import { SQUARES } from 'chess.js';
import { isEnginePosition, isLegalPosition, openPosition } from '$features/chessJs/positions';
import { finalPosition, hasIllegalStart } from '$features/pgn/pgnMulti';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const NO_KINGS = '8/pp3ppp/4p3/3p4/3P4/4P3/PP3PPP/8 w - - 0 1';
const TWO_KINGS = '4k3/8/8/8/8/8/8/K3K2R w K - 0 1';
const EDGE_PAWN = '4k2P/8/8/8/8/8/8/p3K3 w - - 0 1';
const EDGE_PAWN_BLACK = '4k2P/8/8/8/8/8/8/p3K3 b - - 0 1';

test('opens positions that cannot occur in a game', () => {
  for (const fen of [NO_KINGS, TWO_KINGS, EDGE_PAWN, EDGE_PAWN_BLACK]) {
    expect(isLegalPosition(fen)).toBe(false);
    expect(openPosition(fen).fen()).toBe(fen);
    expect(isEnginePosition(fen)).toBe(false);
  }
});

test('plays and takes back every move without losing a piece', () => {
  for (const fen of [NO_KINGS, TWO_KINGS, EDGE_PAWN, EDGE_PAWN_BLACK]) {
    const chess = openPosition(fen);
    const count = () => SQUARES.filter((square) => chess.get(square)).length;
    const pieces = count();
    const moves = chess.moves();
    expect(moves.length).toBeGreaterThan(0);
    for (const san of moves) {
      const move = chess.move(san);
      expect(count()).toBe(pieces - (move.captured ? 1 : 0));
      expect(() => openPosition(move.after).moves()).not.toThrow();
      chess.undo();
      expect(chess.fen()).toBe(fen);
    }
  }
});

test('drops castling rights without the king or rook for them', () => {
  expect(openPosition('8/8/8/8/8/8/8/R6R w KQ - 0 1').moves()).not.toContain('O-O');
  expect(openPosition(TWO_KINGS).moves()).toContain('O-O');
});

test('still rejects text that is not a position', () => {
  for (const fen of ['', 'hello', '8/8/8/8 w - - 0 1', '9/8/8/8/8/8/8/8 w - - 0 1', '8/8/8/8/8/8/8/7x w - - 0 1', '8/8/8/8/8/8/8/8 x - - 0 1'])
    expect(() => openPosition(fen), fen).toThrow();
});

test('the engine is not given a position where a king can be captured', () => {
  const fen = '4k3/8/8/8/8/8/8/4RK2 w - - 0 1';
  expect(isLegalPosition(fen)).toBe(true); // as before: chess.js accepts it
  expect(isEnginePosition(fen)).toBe(false);
  expect(isEnginePosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).toBe(true);
});

test('thumbnails and the flashcard check read the start position', () => {
  const pgn = `[SetUp "1"]\n[FEN "${NO_KINGS}"]\n\n1. e4 dxe4 *`;
  expect(hasIllegalStart(pgn)).toBe(true);
  expect(hasIllegalStart('1. e4 *')).toBe(false);
  expect(finalPosition(pgn)).toMatchObject({ lastMove: ['d5', 'e4'] });
});
