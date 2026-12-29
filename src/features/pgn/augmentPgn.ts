import type { Move } from 'chess.js';
import type { SanPromotions, CustomPgnMove, PgnPath, LineTraversalContext, ResultTypes, CustomDiags } from '$Types/ChessStructs';
import { Chess } from 'chess.js';
import { navigatePrevMove } from '$features/pgn/pgnNavigate';
import { NULL_MOVE } from '$features/pgn/pgnParsing';

/** A null move as UCI writes it. Engines don't take it as input, see EngineStore */
export const NULL_UCI = '0000';

// Reconstructs game state by current path

export function augmentPgnTree(
  moves: CustomPgnMove[],
  parentLinePath: PgnPath,
  chess: Chess,
  mapToPopulate: Map<string, CustomPgnMove>,
  lineContext: LineTraversalContext = { positionFrequency: new Map(), resultDiags: [] },
): void {
  if (!moves) return;

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const currentPath: PgnPath = [...parentLinePath, i];

    let moveResult;
    try {
      // Catch illegal moves rejected by chess.js
      moveResult = chess.move(move.notation.notation);
      if (!moveResult) throw new Error('Move returned null');
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : 'Invalid move';
      throw new Error(`Move legality error on "${move.notation.notation}": ${errMsg}`);
    }

    const positionHash = getPositionHash(moveResult.after);
    checkLineContext(moveResult, positionHash, lineContext);
    const positionFrequency = lineContext.positionFrequency.get(positionHash)!;


    const isLeafNode = i === moves.length - 1 && (!move.variations || move.variations.length === 0);

    const gameState = getGameState(moveResult, isLeafNode, positionFrequency, chess);

    // Generate history
    const prevPath = navigatePrevMove(currentPath);
    const history = getMoveHistory(prevPath, mapToPopulate, moveResult);

    // Mutate the original reference mapped from the parsed PGN
    Object.assign(move, buildCustomPgnMove(moveResult, currentPath, gameState, lineContext, history, move));

    // update map
    const pathKey = currentPath.join(',');
    mapToPopulate.set(pathKey, move);

    if (move.variations) {
      move.variations.forEach((variation, varIndex) => {
        const variationPath: PgnPath = [...currentPath, 'v', varIndex];
        chess.undo(); // Undo parent move

        // Pass a CLONED context map so branches don't pollute each other's history
        const branchContext: LineTraversalContext = {
          positionFrequency: new Map(lineContext.positionFrequency),
          resultDiags: []
        };
        augmentPgnTree(variation, variationPath, chess, mapToPopulate, branchContext);
        chess.move(move.notation.notation);
      });
    }
  }
  // Backtrack to start of branch
  for (let i = 0; i < moves.length; i++) chess.undo();
}

export function addMoveToPgn(
  move: Move,
  currentPath: PgnPath,
  moveMap: Map<string, CustomPgnMove>,
  rootMoves: CustomPgnMove[],
  chess: Chess,
): PgnPath {
  // calculate the "Candidate" move
  let nextPathCandidate: PgnPath;
  if (currentPath.length === 0) {
    nextPathCandidate = [0];
  } else {
    const last = currentPath.at(-1) as number;
    nextPathCandidate = currentPath.with(-1, last + 1);
  }

  // check for Collision (ergo. new variation)
  const collisionMove = moveMap.get(nextPathCandidate.join(','));
  const isVariation = collisionMove && collisionMove.turn === move.color;

  let nextMovePath: PgnPath = nextPathCandidate;

  if (isVariation) {
    if (!collisionMove.variations) collisionMove.variations = [];
    const newVarIndex = collisionMove.variations.length;
    nextMovePath = [...nextPathCandidate, 'v', newVarIndex, 0];
  }

  // Calculate threefold repetition by walking back up the specific path
  let contextPath = currentPath;
  const currentHash = getPositionHash(move.after);

  // Create a context map for new move
  const moveContext: LineTraversalContext = {
    positionFrequency: new Map([
      [currentHash, 1]
    ]),
    resultDiags: []
  };
  while (contextPath.length > 0) {
    const parentMove = moveMap.get(contextPath.join(','));
    if (parentMove) {
      const parentHash = getPositionHash(parentMove.after);
      checkLineContext(parentMove, parentHash, moveContext);
    }
    contextPath = navigatePrevMove(contextPath);
  }

  const positionFrequency = moveContext.positionFrequency.get(currentHash)!;

  const isLeafNode = true; // Added moves are inherently leaves until variations are added
  const gameState = getGameState(move, isLeafNode, positionFrequency, chess);

  // Generate history (currentPath here represents the parent's path)
  const history = getMoveHistory(currentPath, moveMap, move);

  const newCustomPgnMove = buildCustomPgnMove(move, nextMovePath, gameState, moveContext, history);

  // update the tree AND update map with proxy
  // must push to the store first, then retrieve the PROXY from the store to put in the map.
  if (isVariation) {
    // add as new Variation
    // push a new array containing the move
    collisionMove!.variations.push([newCustomPgnMove]);

    // retrieve the proxy: last variation array -> first move in that array
    const newVarLine = collisionMove!.variations.at(-1);
    const addedMoveProxy = newVarLine![0];

    moveMap.set(nextMovePath.join(','), addedMoveProxy);
  } else if (nextMovePath.length === 1) {
    // mainline move (e.g. 1. e4)
    rootMoves.push(newCustomPgnMove);

    // retrieve the proxy after to ensure moveMap is consistent with rootMoves $state rune
    const addedMoveProxy = rootMoves.at(-1)!;

    moveMap.set(nextMovePath.join(','), addedMoveProxy);
  } else {
    // appending to an existing line
    const variationRootPath = nextMovePath.slice(0, -3);

    if (
      variationRootPath.length === 0 &&
      nextMovePath.length > 1 &&
      typeof nextMovePath[1] === 'number'
    ) {
      // extending root main line
      rootMoves.push(newCustomPgnMove);
      const addedMoveProxy = rootMoves.at(-1)!;
      moveMap.set(nextMovePath.join(','), addedMoveProxy);
    } else if (variationRootPath.length > 0) {
      // extending a variation
      const lineParent = moveMap.get(variationRootPath.join(','));
      const varIndex = nextMovePath.at(-2) as number;

      if (lineParent && lineParent.variations[varIndex]) {
        lineParent.variations[varIndex].push(newCustomPgnMove);

        // retrieve proxy
        const addedMoveProxy = lineParent.variations[varIndex].at(-1)!;
        moveMap.set(nextMovePath.join(','), addedMoveProxy);
      }
    } else if (nextMovePath.every((x) => typeof x === 'number')) {
      // fallback for simple numeric path extension
      rootMoves.push(newCustomPgnMove);
      const addedMoveProxy = rootMoves.at(-1)!;
      moveMap.set(nextMovePath.join(','), addedMoveProxy);
    }
  }

  return nextMovePath;
}

/**
 * Helper Functions
 */

// chess.js gives a null move as the king staying where it is
const toUci = (move: Pick<Move, 'san' | 'from' | 'to'> & { promotion?: string }) =>
  move.san === NULL_MOVE ? NULL_UCI : move.from + move.to + (move.promotion?.toLowerCase() || '');

function getMoveHistory(
  prevPath: PgnPath,
  moveMap: Map<string, CustomPgnMove>,
  currentMove: Move | any
) {
  const moves = [{
    san: currentMove.san,
    uci: toUci(currentMove),
    turn: currentMove.color,
    moveNumber: parseInt(currentMove.before.split(' ')[5], 10)
  }];

  let contextPath = prevPath ?? [];

  while (contextPath.length > 0) {
    const parentMove = moveMap.get(contextPath.join(','));
    if (parentMove) {
      moves.unshift({
        san: parentMove.san,
        uci: toUci(parentMove),
        turn: parentMove.turn,
        moveNumber: parseInt(parentMove.before.split(' ')[5], 10)
      });
    }
    contextPath = navigatePrevMove(contextPath);
  }

  const historySan = moves.reduce((acc, m, i) => {
    if (m.turn === 'w') {
      return `${acc} ${m.moveNumber}. ${m.san}`.trim();
    }
    // Guard for Black making the first move in the sequence
    if (i === 0) {
      return `${m.moveNumber}... ${m.san}`;
    }
    return `${acc} ${m.san}`;
  }, '');

  return {
    historySan,
    historyUci: moves.map(m => m.uci).join(' ')
  };
}

const drawDiagKeys: CustomDiags[] = ['_Draw_Type'];

function checkLineContext(
  move: CustomPgnMove | Move,
  moveHash: string,
  lineContext: LineTraversalContext
  ): void {
  lineContext.positionFrequency.set(
    moveHash, (lineContext.positionFrequency.get(moveHash) || 0) + 1
  );

  // Fresh chess.js moves have no diags yet; only parsed/custom moves do
  const commentDiag = 'commentDiag' in move ? move.commentDiag : undefined;
  if (commentDiag) {
    drawDiagKeys.forEach((key) => {
      const moveResult = commentDiag[key] as ResultTypes;
      if (moveResult && !lineContext.resultDiags.includes(moveResult)) {
        lineContext.resultDiags.push(moveResult);
      }
    });
  }
}

function getDrawType(move: CustomPgnMove): ResultTypes {
  // Text to use in a custom diag

  if (!move.isDraw) return undefined;

  if (move.isStalemate) {
    return 'Draw: Stalemate';
  } else if (move.isThreefoldRepetition) {
    return 'Draw: Threefold Repetition';
  } else if (move.isDrawByFiftyMoves) {
    return 'Draw: Fifty Moves';
  } else if (move.isInsufficientMaterial) {
    return 'Draw: Insufficient Material';
  }
  return 'Draw: By Agreement'; // Fallback string
}

function checkInsufficientMaterial(fenPosition: string) {
  // Extract just the piece letters
  const pieces = fenPosition.replace(/[^a-zA-Z]/g, '');

  // If any pawns, rooks, or queens exist, material is sufficient
  if (/[pPqQrR]/.test(pieces)) return false;

  // A diagram without both kings isn't a drawn game
  if (!pieces.includes('K') || !pieces.includes('k')) return false;

  // Remaining cases: Kings only, or K+B vs K, K+N vs K.
  // (Note: K+B vs K+B of same color is technically a draw, but rare enough
  // that a length check handles 99% of realistic insufficient material states).
  return pieces.length <= 3;
}

function getPositionHash(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

// Works on both chess.js moves and CustomPgnMoves: only san/before/after are needed
function getGameState(
  move: Pick<Move, 'san' | 'before' | 'after'>,
  isLeafNode: boolean,
  positionFrequency: number,
  chess: Chess,
) {
  /**
  * --- ---- Check for game state rules ---- ---
  * Using chess.js here is easier but very slow
  */

  const san = move.san;
  const moveNumber = parseInt(move.before.split(' ')[5] as string);

  const afterFenParts = move.after.split(' ');
  const isThreefoldRepetition = positionFrequency >= 3;
  const isStalemate = isLeafNode && !san.includes('+') ? chess.isStalemate() : false;
  const isDrawByFiftyMoves = parseInt(afterFenParts[4], 10) >= 100;
  const isInsufficientMaterial = checkInsufficientMaterial(afterFenParts[0]);
  const isCheckmate = san.includes('#');
  const isDraw = isThreefoldRepetition || isStalemate || isDrawByFiftyMoves || isInsufficientMaterial;

  return {
    moveNumber,
    isCheck: san.includes('+'),
    isCheckmate,
    isStalemate,
    isThreefoldRepetition,
    isDrawByFiftyMoves,
    isInsufficientMaterial,
    isDraw,
    isGameOver: isCheckmate || isDraw
  };
}

function buildCustomPgnMove(
  moveResult: Move | any,
  movePath: PgnPath,
  gameState: ReturnType<typeof getGameState>,
  lineContext: LineTraversalContext,
  history: { historySan: string; historyUci: string },
  baseMove?: CustomPgnMove
): CustomPgnMove {
  const promotionCheck = moveResult.san.match(/=([QRBN])/);

  const move: CustomPgnMove = {
    notation: baseMove?.notation || {
      check: moveResult.san.includes('+') ? '+' : undefined,
      notation: moveResult.san,
      fig: moveResult.piece,
      strike: moveResult.san.includes('x') ? 'x' : null,
      col: moveResult.to[0],
      row: moveResult.to[1],
      promotion: promotionCheck ? promotionCheck[0] : null,
    },
    historySan: history.historySan,
    historyUci: history.historyUci,
    commentDiag: baseMove?.commentDiag || {},
    commentAfter: baseMove?.commentAfter || undefined,
    commentMove: baseMove?.commentMove || undefined,
    turn: moveResult.color,
    before: moveResult.before,
    after: moveResult.after,
    from: moveResult.from,
    to: moveResult.to,
    flags: moveResult.flags,
    san: moveResult.san,
    promotion: (moveResult.promotion?.toUpperCase() as SanPromotions) ?? undefined,
    variations: baseMove?.variations || [],
    nag: baseMove?.nag || [],
    pgnPath: movePath,
    ...gameState
  };

  const drawType = getDrawType(move);
  // Was line result already marked?
  if (drawType && !lineContext.resultDiags.includes(drawType)) {
    lineContext.resultDiags.push(drawType);
    move.commentDiag._Draw_Type = drawType;
  }

  return move;
}

