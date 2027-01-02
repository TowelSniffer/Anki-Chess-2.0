import { tick } from 'svelte';
import type { Move, Square } from 'chess.js';
import type { CustomPgnMove, PgnPath } from '$Types/ChessStructs';
import type { GameStore } from '$stores/gameStore.svelte';
import { playSound } from '$features/audio/audio';
import { navigateNextMove } from '$features/pgn/pgnNavigate';
import { isPuzzleMode } from './boardModes';
import { getLegalMove, type MoveInput } from './chessFunctions';
import { showViewer } from '$anki/actions';
import { setTrackedTimeout } from '$utils/toolkit/whiteElephantDraw';
import { blunderNags } from '$features/pgn/nags';

// --- Helper Functions ---

function isSameMove(pgnMove: CustomPgnMove, playedMove: Move): boolean {
  return (
    pgnMove.from === playedMove.from &&
    pgnMove.to === playedMove.to &&
    // chess.js uses lowercase for promotion, PGN often uses uppercase
    (pgnMove.promotion?.toLowerCase() ?? null) === (playedMove.promotion ?? null)
  );
}

function findMatchingPath(store: GameStore, playedMove: Move): PgnPath | null {
  const nextMainPath = navigateNextMove(store.pgnPath);

  const nextMainMove = store.getMoveByPath(nextMainPath);
  if (!nextMainMove) return null;

  // A) Check Main Line
  if (isSameMove(nextMainMove, playedMove)) {
    return nextMainPath;
  }

  // B) Check Variation Lines
  const isVariations = nextMainMove.variations?.length;
  const rejectVariations = isPuzzleMode(store.boardMode) && !store.getUserConfig.acceptVariations;
  if (rejectVariations || !isVariations) return null;

  // Loop through Variations
  for (const variationLine of nextMainMove.variations) {
    const variationCheck = variationLine[0];
    if (isSameMove(variationCheck, playedMove)) {
      return variationCheck.pgnPath;
    }
  }

  return null;
}

/** The engine's move in AI mode: its reply to the user, or its opening move (see startAiGame) */
async function playEngineMove(store: GameStore): Promise<void> {
  const fen = store.fen;
  const uciMoves = store.currentMove?.historyUci || '';
  try {
    const bestMoveUci = await store.engineStore.requestMove({
      fen,
      startFen: store.startFen,
      uciMoves,
    });
    // Another card, or the game was restarted, while it was thinking
    if (!bestMoveUci || store.boardMode !== 'AI' || store.fen !== fen) return;
    const aiMove = getLegalMove(bestMoveUci, fen); // Validate SAN
    if (!aiMove) return;

    const aiUci = aiMove.from + aiMove.to + (aiMove.promotion || '');
    const aiPos = {
      fen: aiMove.after,
      startFen: store.startFen,
      uciMoves: `${uciMoves ? `${uciMoves} ` : ''}${aiUci}`,
    };
    store.engineStore.requestMove(aiPos, 100); // Brief eval for engine move
    setTrackedTimeout(async () => {
      if (store.fen !== fen) return;
      store.addMove(aiMove);
      await tick(); // the board shows the engine's move, and which replies are legal
      if (store.fen === aiMove.after) store.cg?.playPremove(); // dropped when it isn't legal
    }, store.aiDelayTime || 300);
  } catch (e) {
    console.log('AI failed to move', e);
  }
}

/** Starts the engine for an AI card. With Flip PGN on it has the side to move, and opens. */
export async function startAiGame(store: GameStore): Promise<void> {
  const game = store.rootGame;
  await store.engineStore.aiInit({
    fen: store.fen,
    startFen: store.startFen,
    uciMoves: store.currentMove?.historyUci || '',
  });
  const stillHere = store.boardMode === 'AI' && store.rootGame === game && store.engineStore.enabled;
  if (stillHere && !store.isGameOver && store.turn === store.opponentColor[0]) {
    await playEngineMove(store);
  }
}

// --- Main Handler ---

export async function handleUserMove(
  store: GameStore,
  orig: Square,
  dest: Square,
  san?: string,
  promotionRole?: string,
) {
  // Clear any existing wrong move highlight on new attempt
  store.wrongMove = null;

  const moveObject: MoveInput = promotionRole
    ? { from: orig, to: dest, promotion: promotionRole }
    : { from: orig, to: dest };
  const move = getLegalMove(san ?? moveObject, store.fen);
  if (!move) return;

  if (store.boardMode === 'AI') {
    store.addMove(move);
    if (!store.isGameOver) await playEngineMove(store);
  } else if (store.boardMode === 'Viewer') {
    const existingPath = findMatchingPath(store, move);
    if (existingPath) store.pgnPath = existingPath;
    else store.addMove(move);
  } else {
    playPuzzleMove(store, move);
  }
}

// --- Puzzles ---
// What follows a move plays out in store.playback, each step scheduling the next:
//   right move -> the opponent's reply
//   wrong move -> taken back -> (too many of them) the right move -> the opponent's reply

function playPuzzleMove(store: GameStore, move: Move): void {
  store.timerStore.pause();

  const path = findMatchingPath(store, move);
  // Wrong moves are kept in the PGN for the back side, marked with $1001
  const triedBefore = !!path && !!store.getMoveByPath(path)?.nag?.includes('$1001');

  if (path && !triedBefore) {
    playRightMove(store, path);
  } else {
    if (!triedBefore) store.addMove(move);
    playWrongMove(store, move);
  }

  // Otherwise it waits for the playback to end
  if (!store.playback.isPlaying) store.timerStore.resume();
}

function playRightMove(store: GameStore, path: PgnPath): void {
  store.pgnPath = path;
  if (store.boardMode === 'Puzzle') markPlayed(store);

  if (finishIfSolved(store) || store.boardMode === 'Study') return;

  store.timerStore.extend(store.getUserConfig.increment, store.aiDelayTime);
  store.playback.next(store.aiDelayTime, () => playOpponentMove(store));
}

/** Marks the move as found by the user. One the PGN calls a mistake fails the puzzle. */
function markPlayed(store: GameStore): void {
  const move = store.currentMove;
  if (!move) return;
  move.nag ??= [];
  if (!move.nag.includes('$1000')) move.nag.push('$1000');
  if (move.nag.some((n) => blunderNags.includes(n) || n === '$6')) {
    move.nag.push('$1001');
    store.mistakes++;
    store.failPuzzle();
  }
  store.saveMovesToStorage();
}

function playWrongMove(store: GameStore, move: Move): void {
  store.mistakes++;
  store.mistakesOnMove++;
  store.scorePuzzle();
  const isFailed = store.mistakesOnMove > store.getUserConfig.handicap;

  playSound('error');
  store.wrongMove = { from: move.from, to: move.to };
  store.customAnimation({ preFen: move.after, animate: true });

  store.playback.next(store.aiDelayTime, () => {
    store.customAnimation({ preFen: move.before, animate: true });
    if (isFailed) {
      store.wrongMove = null;
      store.playback.next(store.aiDelayTime, () => playAnswer(store));
    }
  });
}

/** Plays the move the user didn't find */
function playAnswer(store: GameStore): void {
  store.pgnPath = navigateNextMove(store.pgnPath); // Default to mainline
  if (finishIfSolved(store) || store.boardMode === 'Study') return;
  store.playback.next(store.aiDelayTime, () => playOpponentMove(store));
}

/** Plays the opponent's move from the PGN, picking one at random where there are several */
export function playOpponentMove(store: GameStore): void {
  // Clear any existing wrong move highlight
  store.wrongMove = null;

  const nextPath = navigateNextMove(store.pgnPath);
  const nextMove = store.getMoveByPath(nextPath);
  // Only play if it's the opponent's turn
  if (nextMove?.turn !== store.opponentColor[0]) return;

  const candidates: PgnPath[] = [nextPath];
  if (store.getUserConfig.acceptVariations) {
    nextMove.variations?.forEach((line: CustomPgnMove[]) => candidates.push(line[0].pgnPath));
  }
  store.pgnPath = candidates[Math.floor(Math.random() * candidates.length)];
  finishIfSolved(store);
}

function finishIfSolved(store: GameStore): boolean {
  if (!store.isPuzzleComplete) return false;
  store.cg?.selectSquare(null, true);
  store.timerStore.stop();
  store.scorePuzzle();
  showViewer();
  return true;
}
