import type { CustomPgnGame, CustomPgnMove } from '$Types/ChessStructs';
import type { EngineStore } from '$stores/engineStore.svelte';
import { writeEval } from '$features/pgn/evalText';

export function setMoveEval(move: CustomPgnMove, text: string) {
  move.commentDiag ??= {};
  move.commentDiag.eval = text;
}

/** Writes what the engine found about the start of the game onto it, if it looked there */
export function saveStartEval(game: CustomPgnGame, startFen: string, engineStore: EngineStore) {
  const text = engineStore.getCachedEval(startFen);
  if (!text) return;
  game.gameComment ??= {};
  game.gameComment.eval = text;
}

/** Writes what the engine found about the position after a move onto the move, if it looked there */
export function saveMoveEval(move: CustomPgnMove, engineStore: EngineStore) {
  const best = engineStore.getCachedAnalysis(move.after)?.lines[0];
  if (!best) return;

  let value = best.scoreNormalized;
  if (best.isMate) {
    // Counted from before the move: when it is the mating side's, it is one of the moves to mate
    if (value > 0 && move.turn === 'w') value += 1;
    else if (value < 0 && move.turn === 'b') value -= 1;
  }
  setMoveEval(move, writeEval(value, best.isMate));
}

/** Writes all that the engine found onto a game, for saving it */
export function saveEvals(game: CustomPgnGame, startFen: string, engineStore: EngineStore) {
  if (game.tags) saveStartEval(game, startFen, engineStore);

  const saveLine = (moves: CustomPgnMove[]) => {
    for (const move of moves) {
      saveMoveEval(move, engineStore);
      move.variations?.forEach(saveLine);
    }
  };
  saveLine(game.moves);
}
