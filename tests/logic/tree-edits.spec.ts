// Deleting and reordering lines: what is left of the tree, and where the open move is then.
import { test, expect } from '@playwright/test';
import { Chess } from 'chess.js';
import type { CustomPgnGame, CustomPgnMove, PgnPath } from '../../src/Types/ChessStructs';
import { augmentPgnTree } from '../../src/features/pgn/augmentPgn';
import { parsePGN } from '../../src/features/pgn/pgnParsing';
import {
  locate,
  makeMainLine,
  pathsOf,
  promoteVariation,
  removeFrom,
} from '../../src/features/pgn/treeEdits';

function read(pgn: string): CustomPgnGame {
  const { parsedPgn } = parsePGN(pgn);
  augmentPgnTree(parsedPgn.moves, [], new Chess(), new Map());
  return parsedPgn;
}

/** The moves leading to each move, in order */
const lines = (game: CustomPgnGame) =>
  [...pathsOf(game.moves).keys()].map((m) => m.historySan.replace(/\d+\.+ /g, ''));

/** Each move leads on from the ones before it, wherever it has been moved to */
function check(game: CustomPgnGame) {
  const before = lines(game).sort();
  augmentPgnTree(game.moves, [], new Chess(), new Map()); // throws at a move out of place
  expect(lines(game).sort()).toEqual(before);
  // All moves at once: an expect() for each takes most of the test's time
  const places = [...pathsOf(game.moves)];
  expect(places.map(([move]) => move.pgnPath)).toEqual(places.map(([, path]) => path));
  const lost = places.filter(([move, path]) => {
    const { line, index } = locate(game.moves, path)!;
    return line[index] !== move;
  });
  expect(lost).toEqual([]);
}

test('where nothing is', () => {
  const game = read('1. e4 e5 (1... c5) 2. Nf3 *');
  expect(locate(game.moves, [])).toBeNull();
  for (const path of [[], [7, 'v', 0, 0], [1, 'v', 3, 0], [2]] as PgnPath[]) {
    promoteVariation(game.moves, path);
    makeMainLine(game, path);
  }
  removeFrom(game.moves, [1, 'v', 3, 0]);
  expect(lines(game)).toEqual(['e4', 'e4 e5', 'e4 c5', 'e4 e5 Nf3']);
});

test('the order of the variations', () => {
  const game = read('1. e4 e5 (1... c5 2. Nf3) (1... e6) (1... c6) 2. Nc3 *');
  const first = () =>
    [game.moves[1], ...game.moves[1].variations.map((v) => v[0])].map((m) => m.san);
  promoteVariation(game.moves, [1, 'v', 2, 0]);
  expect(first()).toEqual(['e5', 'c5', 'c6', 'e6']);
  promoteVariation(game.moves, [1, 'v', 0, 1]); // is the first one
  expect(first()).toEqual(['e5', 'c5', 'c6', 'e6']);
  makeMainLine(game, [1, 'v', 1, 0]);
  expect(first()).toEqual(['c6', 'e5', 'c5', 'e6']);
  expect(game.moves.length).toBe(2); // 2. Nc3 went with 1... e5
  check(game);
});

test('random trees and changes', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;

  const grow = (moves: string[], depth: number): string => {
    const chess = new Chess();
    moves.forEach((m) => chess.move(m));
    let text = '';
    for (let i = 0; i < 2 + random(4) && !chess.isGameOver(); i++) {
      const line = chess.history();
      const options = chess.moves().sort();
      const san = options[random(options.length)];
      const number = `${Math.floor(line.length / 2) + 1}${line.length % 2 ? '...' : '.'} `;
      text += `${number}${san} `;
      const others = options.filter((m) => m !== san);
      for (let v = random(3); v > 0 && depth > 0 && others.length; v--) {
        const other = others.splice(random(others.length), 1)[0];
        text += `(${number}${other} ${grow([...line, other], depth - 1)}) `;
      }
      chess.move(san);
    }
    return text;
  };

  for (let n = 0; n < 40; n++) {
    const game = read(`${grow([], 2)}*`);
    for (let i = 0; i < 8; i++) {
      const moves = [...pathsOf(game.moves)];
      if (!moves.length) break;
      const [move, path] = moves[random(moves.length)];
      const before = lines(game);
      const isVariation = path.includes('v');

      if (random(3) === 0) {
        // Gone with it: what comes after it, and on its first variations what is played instead
        const gone = new Set<CustomPgnMove>();
        const { line, index } = locate(game.moves, path)!;
        pathsOf(line.slice(index)).forEach((_, m) => gone.add(m));
        removeFrom(game.moves, path);
        expect([...pathsOf(game.moves).keys()]).toEqual(
          moves.map(([m]) => m).filter((m) => !gone.has(m)),
        );
      } else if (random(2)) {
        promoteVariation(game.moves, path);
        expect(lines(game).sort()).toEqual(before.sort());
      } else {
        makeMainLine(game, path);
        expect(lines(game).sort()).toEqual(before.sort());
        // It was in a variation: now one level further up
        const depth = (p: PgnPath) => p.filter((x) => x === 'v').length;
        const now = pathsOf(game.moves).get(move)!;
        expect(depth(now)).toBe(depth(path) - (isVariation ? 1 : 0));
      }
      check(game);
    }
  }
});
