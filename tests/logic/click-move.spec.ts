import { test, expect } from '@playwright/test';
import { moveForClick, type BoardClick } from '$features/board/clickMove';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

// Both knights and the king can go to d2, only the rook to h5
const fen = '4k3/8/8/8/8/5N2/8/1N2K2R w K - 0 1';
const arrow = (san: string, dest: string, brush: string) => ({ orig: 'a1', dest, san, brush }) as any;
const clicked = (click: Partial<BoardClick>) =>
  moveForClick({ fen, square: 'd2', arrows: [], singleClick: true, ...click })?.san ?? null;

test('leaves a move by the selected piece to Chessground', () => {
  const arrows = [arrow('Nbd2', 'd2', 'mainLine')];
  expect(clicked({ selected: 'f3', arrows })).toBeNull();
  expect(clicked({ selected: 'b1', arrows })).toBeNull();
  expect(clicked({ selected: 'h1', arrows })).toBe('Nbd2'); // it can't go there
  expect(clicked({ selected: 'h1', square: 'h5' })).toBeNull();
});

test('a promotion by the selected pawn is left alone, other squares of the last rank are not', () => {
  const fen = '4k3/P7/8/8/8/8/8/4K2R w K - 0 1';
  expect(clicked({ fen, selected: 'a7', square: 'a8', arrows: [arrow('a8=Q', 'a8', 'mainLine')] })).toBeNull();
  expect(clicked({ fen, selected: 'a7', square: 'h8' })).toBe('Rh8+');
  expect(clicked({ fen, square: 'a8', arrows: [arrow('a8=N', 'a8', 'mainLine')] })).toBe('a8=N');
});

test('takes the main line first, then the arrows by importance', () => {
  const arrows = [
    arrow('Kd2', 'd2', 'stockfish'),
    arrow('Nfd2', 'd2', 'altLine'),
    arrow('Nbd2', 'd2', 'blunderLine'),
  ];
  expect(clicked({ arrows, mainMove: 'Nbd2' })).toBe('Nbd2');
  expect(clicked({ arrows })).toBe('Nfd2');
  expect(clicked({ arrows: arrows.toReversed(), engineMove: 'Kd2' })).toBe('Nfd2');
  expect(clicked({ arrows, mainMove: 'Rh5' })).toBe('Nfd2'); // it goes elsewhere
});

test("takes the engine's best move to the square when only it has arrows there", () => {
  const arrows = [arrow('Kd2', 'd2', 'stockfishAlt'), arrow('Nfd2', 'd2', 'stockfishAlt')];
  expect(clicked({ arrows, engineMove: 'Nfd2', singleClick: false })).toBe('Nfd2');
});

test('arrows work with single click off, squares without one do not', () => {
  const arrows = [arrow('Rh5', 'h5', 'altLine')];
  expect(clicked({ square: 'h5', arrows, singleClick: false })).toBe('Rh5');
  expect(clicked({ square: 'h5', singleClick: false })).toBeNull();
  expect(clicked({ engineMove: 'Nfd2', singleClick: false })).toBeNull();
});

test('a pawn that is the only piece to reach a square asks what to promote to', () => {
  const click = { square: 'a8', arrows: [], singleClick: true } as const;
  const pawn = '4k3/P7/8/8/8/8/8/4K2R w K - 0 1';
  const ask = { from: 'a7', to: 'a8' };
  expect(moveForClick({ ...click, fen: pawn })).toEqual(ask);
  expect(moveForClick({ ...click, fen: pawn, engineMove: 'a8=Q+' })).toEqual(ask);
  expect(moveForClick({ ...click, fen: pawn, singleClick: false })).toBeNull();
  // A knight can go there too; another pawn can
  expect(moveForClick({ ...click, fen: '4k3/P7/1N6/8/8/8/8/4K3 w - - 0 1' })).toBeNull();
  const pawns = '1n2k3/P1P5/8/8/8/8/8/4K3 w - - 0 1';
  expect(moveForClick({ ...click, fen: pawns, square: 'b8' })).toBeNull();
  expect(moveForClick({ ...click, fen: pawns, square: 'b8', engineMove: 'axb8=N' })?.san).toBe('axb8=N');
});

test('single click plays the only move to a square, or the engine picks', () => {
  expect(clicked({ square: 'h5' })).toBe('Rh5');
  expect(clicked({})).toBeNull();
  expect(clicked({ engineMove: 'Nfd2' })).toBe('Nfd2');
  expect(clicked({ square: 'a8' })).toBeNull(); // nothing can go there
  expect(clicked({ square: 'f3' })).toBeNull(); // picking up a piece
});
