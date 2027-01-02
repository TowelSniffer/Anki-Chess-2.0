import type { CustomPgnGame, CustomPgnMove, PgnPath } from '$Types/ChessStructs';

/**
 * Changes to the shape of a game's move tree.
 *
 * A path leads to a move: [2] is the third move of the main line, and [2, 'v', 0, 1] the second
 * move of the first variation on it. Moves keep their own path, and more that depends on where
 * they are, which is out of date after these: see MoveTree, which works it out again.
 */

/** The line a move is in, and where in that line */
export function locate(moves: CustomPgnMove[], path: PgnPath) {
  let line: CustomPgnMove[] | undefined = moves;
  for (let i = 0; i + 1 < path.length; i += 3) {
    line = line?.[path[i] as number]?.variations?.[path[i + 2] as number];
  }
  return line && path.length ? { line, index: path.at(-1) as number } : null;
}

/** The variation a move is in: which one it is, and the path of the move it is played instead of */
function variationOf(path: PgnPath) {
  const v = path.lastIndexOf('v');
  return v === -1 ? null : { instead: path.slice(0, v), index: path[v + 1] as number };
}

/** Where every move is now */
export function pathsOf(moves: CustomPgnMove[]): Map<CustomPgnMove, PgnPath> {
  const paths = new Map<CustomPgnMove, PgnPath>();
  const walk = (line: CustomPgnMove[], start: PgnPath) =>
    line.forEach((move, i) => {
      const path = [...start, i];
      paths.set(move, path);
      move.variations?.forEach((variation, n) => walk(variation, [...path, 'v', n]));
    });
  walk(moves, []);
  return paths;
}

/** Removes a move and everything after it */
export function removeFrom(moves: CustomPgnMove[], path: PgnPath) {
  const at = locate(moves, path);
  if (!at) return;
  at.line.splice(at.index);

  const variation = variationOf(path);
  if (at.line.length || !variation) return;
  const parent = locate(moves, variation.instead)!;
  parent.line[parent.index].variations.splice(variation.index, 1);
}

/** Moves the variation a move is in one place up among the variations next to it */
export function promoteVariation(moves: CustomPgnMove[], path: PgnPath) {
  const variation = variationOf(path);
  if (!variation?.index || !locate(moves, path)) return; // the first one has nowhere to go
  const parent = locate(moves, variation.instead)!;
  const { variations } = parent.line[parent.index];
  variations.splice(variation.index - 1, 0, ...variations.splice(variation.index, 1));
}

/**
 * Swaps the variation a move is in with the line it branches off. That line becomes the first
 * variation on it, with the other variations after it.
 */
export function makeMainLine(game: CustomPgnGame, path: PgnPath) {
  const variation = variationOf(path);
  if (!variation || !locate(game.moves, path)) return;
  const parent = locate(game.moves, variation.instead)!;

  const oldLine = parent.line.splice(parent.index);
  const [oldFirst] = oldLine;
  const [newLine] = oldFirst.variations.splice(variation.index, 1);
  const [newFirst] = newLine;
  (newFirst.variations ??= []).push(oldLine, ...oldFirst.variations);
  oldFirst.variations = [];
  parent.line.push(...newLine);

  // What is said about a line, before its first move, goes where the line goes
  const comment = newFirst.commentMove;
  delete newFirst.commentMove;
  if (variation.instead.length === 1 && parent.index === 0) {
    // The main line of the game has it in the game comment
    if (game.gameComment?.comment) oldFirst.commentMove = game.gameComment.comment;
    setGameComment(game, comment);
  } else if (comment) {
    // In the middle of a line there is no place before a move: that is the previous one's comment
    newFirst.commentAfter = [comment, newFirst.commentAfter].filter(Boolean).join(' ');
  }
}

/** Arrows, evaluation and the like at the start of the game stay */
export function setGameComment(game: CustomPgnGame, text?: string) {
  if (text) (game.gameComment ??= {}).comment = text;
  else delete game.gameComment?.comment;
}
