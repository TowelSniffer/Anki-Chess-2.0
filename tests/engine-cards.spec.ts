import { test, expect } from '@playwright/test';
import { isEngineChapter, opensEngineCard, parseMultiPgn } from '$features/pgn/pgnMulti';
import { castlingRights, enginePositionProblem } from '$features/chessJs/positions';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const FEN = '4k3/8/8/8/8/8/8/R3K3 w Q - 0 1';
const PUZZLE = '[ClozeMap "1:0,2:1"]\n[ChapterName "Puzzle"]\n\n1. e4 e5 *';
const ENGINE = `[ChapterName "Engine"]\n[EngineCard "true"]\n[SetUp "1"]\n[FEN "${FEN}"]\n\n*`;
const NOTE = `${PUZZLE}\n\n${ENGINE}`;

test('only the marked chapter of a note is an engine card', () => {
  expect(opensEngineCard(NOTE, 0)).toBe(false);
  expect(opensEngineCard(NOTE, 1)).toBe(true);
  expect(opensEngineCard(NOTE, 9)).toBe(true); // out of range opens the last chapter
  expect(opensEngineCard(PUZZLE, 0)).toBe(false);
  expect(isEngineChapter(ENGINE.replace('true', 'false'))).toBe(false);
});

test('a bare FEN is still an engine card, and gets its own thumbnail', () => {
  expect(opensEngineCard(FEN, 0)).toBe(true);
  expect(parseMultiPgn(FEN)[0].fen).toBe(FEN);
});

test('positions that cannot be played against the engine', () => {
  expect(enginePositionProblem(FEN)).toBeNull();
  expect(enginePositionProblem('8/8/8/8/8/8/8/R3K3 w - - 0 1')).toContain('illegal');
  expect(enginePositionProblem('4k3/8/8/8/8/8/8/4RK2 w - - 0 1')).toContain('king');
  expect(enginePositionProblem('R3k3/7R/8/8/8/8/8/4K3 b - - 0 1')).toContain('over');
});

test('castling rights need the king and rook at home', () => {
  expect(castlingRights('r3k2r/8/8/8/8/8/8/R3K2R', 'qkQK')).toBe('KQkq');
  expect(castlingRights('r3k3/8/8/8/8/8/8/R4K1R', 'KQkq')).toBe('q');
  expect(castlingRights('8/8/8/8/8/8/8/8', 'KQkq')).toBe('');
});
