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

    // Trigger AI Response
    try {
      const enginePos = {
        fen: move.after,
        startFen: store.startFen,
        uciMoves: store.currentMove?.historyUci || '',
      };
      const bestMoveUci = await store.engineStore.requestMove(enginePos);
      if (!bestMoveUci || store.boardMode !== 'AI') return;
      // Play AI Move
      const aiMove = getLegalMove(bestMoveUci, store.fen); // Validate SAN
      if (aiMove) {
        let uciMoves = store.currentMove?.historyUci || '';
        const auUci = aiMove.from + aiMove.to + (aiMove.promotion || '');
        uciMoves += `${uciMoves ? ' ' : ''}${auUci}`;
        const aiPos = {
          fen: aiMove.after,
          startFen: store.startFen,
          uciMoves: uciMoves,
        };
        store.engineStore.requestMove(aiPos, 100); // Brief eval for engine move
        setTrackedTimeout(() => {
          !!getLegalMove(bestMoveUci, store.fen) && store.addMove(aiMove);
        }, store.aiDelayTime || 300);
      }
    } catch (e) {
      console.log('AI failed to move', e);
    }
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
