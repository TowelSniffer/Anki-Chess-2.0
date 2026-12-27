import { tick } from 'svelte';
import type { Move, Square } from 'chess.js';
import type { CustomPgnMove, PgnPath } from '$Types/ChessStructs';
import type { GameStore } from '$stores/gameStore.svelte';
import { playSound } from '$features/audio/audio';
import { navigateNextMove } from '$features/pgn/pgnNavigate';
import { getLegalMove, type MoveInput } from './chessFunctions';
import { showViewer } from '$utils/toolkit/ankiTools';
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
  const isPuzzle = /^(Puzzle|Study)$/.test(store.boardMode);
  const rejectVariations = isPuzzle && !store.getUserConfig.acceptVariations;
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
  // lockBoard resolves this when the board is released (AI reply played / non-puzzle move done)
  void new Promise<void>((resolve) => {
    store.timerStore.pause();
    store.lockBoard = () => {
      store.timerStore.resume();
      store.lockBoard = null;
      resolve();
    };
  });

  if (store.boardMode !== 'Puzzle') {
    store.lockBoard?.();
  }

  // Clear any existing wrong move highlight on new attempt
  store.wrongMove = null;
  let moveObject: string | MoveInput;
  moveObject = promotionRole
    ? { from: orig, to: dest, promotion: promotionRole }
    : { from: orig, to: dest };
  const move = getLegalMove(san ?? moveObject, store.fen);

  if (!move) return;

  if (store.boardMode === 'AI') {
    store.addMove(move);

    if (store.isGameOver) return;

    await playEngineMove(store);
  } else {
    // logic: Existing Path vs New Move
    const existingPath = findMatchingPath(store, move);
    const existingPathMove = existingPath && store.getMoveByPath(existingPath);
    const isPastWrongMoveAttempt = existingPathMove?.nag?.includes('$1001');

    if (existingPath && !isPastWrongMoveAttempt) {
      // A) Move exists in PGN (Main line or Variation)
      store.pgnPath = existingPath;

      // Mark as correct
      if (store.boardMode === 'Puzzle') {
        const correctMoveObj = store.currentMove;
        if (correctMoveObj) {
          if (!correctMoveObj.nag) correctMoveObj.nag = [];
          if (!correctMoveObj.nag.includes('$1000')) correctMoveObj.nag.push('$1000');
          if (correctMoveObj.nag?.some((n) => blunderNags.includes(n) || n === '$6')) {
            correctMoveObj.nag.push('$1001');
            store.errorCount = store.getUserConfig.handicap + 1;
          }
          store.saveMovesToStorage();
        }
        const shouldPlayNext = !checkPuzzleComplete(store);
        if (shouldPlayNext) {
          store.timerStore.extend(store.getUserConfig.increment, store.aiDelayTime);
          playAiMove(store, store.aiDelayTime || 300);
        }
      }
    } else {
      // B) Move does not exist in PGN
      if (store.boardMode === 'Viewer') {
        if (!isPastWrongMoveAttempt) {
          store.addMove(move);
        } else if (existingPath) {
          store.pgnPath = existingPath;
        }
      } else {
        if (!isPastWrongMoveAttempt) {
          store.addMove(move);
          store.saveMovesToStorage();
        }
        // Wrong move in Puzzle mode
        handleWrongMove(store, move);
      }
    }
  }
}

export function playAiMove(store: GameStore, delay: number): void {
  setTrackedTimeout(() => {
    // Clear any existing wrong move highlight
    store.wrongMove = null;
    const nextMovePathCheck = navigateNextMove(store.pgnPath);

    const nextMove = store.getMoveByPath(nextMovePathCheck);

    // Only play if it's the opponent's turn
    if (nextMove && nextMove.turn === store.opponentColor[0]) {
      let candidates: PgnPath[] = [];

      // Check mainline
      candidates.push(nextMovePathCheck);

      // Check variations
      if (store.getUserConfig.acceptVariations && nextMove.variations) {
        nextMove.variations.forEach((variation: CustomPgnMove[]) => {
          candidates.push(variation[0].pgnPath);
        });
      }

      // Pick random continuation
      const randomIndex = Math.floor(Math.random() * candidates.length);
      store.pgnPath = candidates[randomIndex];
      store.timerStore.resume();
    }

    if (store.lockBoard) store.lockBoard();
    checkPuzzleComplete(store);
  }, delay);
}

function _delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function playUserCorrectMove(store: GameStore, delay: number): void {
  // disable interaction until player move is made
  // Clear any existing wrong move highlight
  store.wrongMove = null;

  setTrackedTimeout(() => {
    const nextMainPath = navigateNextMove(store.pgnPath);
    store.pgnPath = nextMainPath; // Default to mainline

    if (store.boardMode === 'Puzzle') {
      playAiMove(store, delay); // then play the AI's response
    } else {
      if (store.lockBoard) store.lockBoard();
    }
    checkPuzzleComplete(store);
  }, delay);
}

async function handleWrongMove(store: GameStore, move: Move): Promise<void> {
  // Track the wrong move
  store.errorCount++;
  store.hasMadeMistake = true;

  // Animate wrong move
  playSound('error');
  store.wrongMove = { from: move.from, to: move.to };
  store.customAnimation({ preFen: move.after, animate: true });
  await _delay(store.aiDelayTime);
  store.customAnimation({ preFen: move.before, animate: true });

  const isFailed = store.errorCount > store.getUserConfig.handicap;

  if (isFailed) {
    playUserCorrectMove(store, store.aiDelayTime); // show the correct user move
  } else {
    if (store.lockBoard) store.lockBoard();
  }
}

function checkPuzzleComplete(store: GameStore): boolean {
  const puzzleComplete = store.isPuzzleComplete;
  if (puzzleComplete) {
    store.cg?.selectSquare(null, true);
    store.timerStore.stop();
    showViewer();
  }
  return puzzleComplete;
}
