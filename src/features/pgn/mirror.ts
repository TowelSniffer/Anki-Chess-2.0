import { swapPlayers } from '$features/pgn/players';
import type { CustomPgnGame, CustomPgnMove, CustomGameComment } from '$Types/ChessStructs';
import { DEFAULT_POSITION } from 'chess.js';

type NotationMap = { [key: string]: string };

export type MirrorState = 'original' | 'original_mirror' | 'invert' | 'invert_mirror';

/**
 * Mirrors a game, unless castling is possible in it: that has no mirror image. The state is picked
 * for the chapter a card opens on, so its other chapters can still be games with castling.
 */
export function mirrorPGN(parsedPGN: CustomPgnGame, mirrorState: MirrorState): MirrorState {
  const pgnBaseFen = parsedPGN.tags?.FEN ?? DEFAULT_POSITION;
  if (mirrorState === 'original' || checkCastleRights(pgnBaseFen)) return 'original';
  parsedPGN.tags ??= {};
  parsedPGN.tags.FEN = mirrorFen(pgnBaseFen, mirrorState);
  mirrorPgnTree(parsedPGN.moves, mirrorState);
  const isInverted = mirrorState.includes('invert');

  if (parsedPGN.tags) {
    // Handle Tag swapping
    if (
      isInverted &&
      parsedPGN.tags.White &&
      parsedPGN.tags.Black &&
      parsedPGN.tags.White.toLowerCase() !== 'white' &&
      parsedPGN.tags.Black.toLowerCase() !== 'black'
    ) {
      // Names, ratings, titles and the result all change sides
      swapPlayers(parsedPGN.tags as Record<string, unknown>);
    }
  }
  if (parsedPGN.gameComment) {
    mirrorDiags(parsedPGN.gameComment, mirrorState);
  }
  return mirrorState;
}

export function assignMirrorState(fen: string): MirrorState {
  const isValidMirrorFen = !checkCastleRights(fen);
  if (!isValidMirrorFen) return 'original';

  const states: MirrorState[] = ['original', 'original_mirror', 'invert', 'invert_mirror'];
  const mirrorRandom = Math.floor(Math.random() * states.length);
  return states[mirrorRandom];
}

const notationMaps: Record<MirrorState, NotationMap> = {
  invert_mirror: {
    q: 'q',
    a: 'a',
    b: 'b',
    c: 'c',
    d: 'd',
    e: 'e',
    f: 'f',
    g: 'g',
    h: 'h',
    '1': '8',
    '2': '7',
    '3': '6',
    '4': '5',
    '5': '4',
    '6': '3',
    '7': '2',
    '8': '1',
  },
  invert: {
    q: 'q',
    a: 'h',
    b: 'g',
    c: 'f',
    d: 'e',
    e: 'd',
    f: 'c',
    g: 'b',
    h: 'a',
    '1': '8',
    '2': '7',
    '3': '6',
    '4': '5',
    '5': '4',
    '6': '3',
    '7': '2',
    '8': '1',
  },
  original_mirror: {
    q: 'q',
    a: 'h',
    b: 'g',
    c: 'f',
    d: 'e',
    e: 'd',
    f: 'c',
    g: 'b',
    h: 'a',
    '1': '1',
    '2': '2',
    '3': '3',
    '4': '4',
    '5': '5',
    '6': '6',
    '7': '7',
    '8': '8',
  },
  original: {
    q: 'q',
    a: 'a',
    b: 'b',
    c: 'c',
    d: 'd',
    e: 'e',
    f: 'f',
    g: 'g',
    h: 'h',
    '1': '1',
    '2': '2',
    '3': '3',
    '4': '4',
    '5': '5',
    '6': '6',
    '7': '7',
    '8': '8',
  },
};

export function checkCastleRights(fen: string): boolean {
  const fenParts = fen.split(' ');
  if (fenParts.length < 3) return false;

  const castlingPart = fenParts[2];
  return castlingPart !== '-';
}

// Reverses a single row of a FEN string.
function mirrorFenRow(row: string): string {
  return row.split('').reverse().join('');
}

// Transforms a FEN string based on the given mirror state.
export function mirrorFen(fullFen: string, mirrorState: MirrorState): string {
  if (mirrorState === 'original') {
    return fullFen;
  }

  const fenParts = fullFen.split(' ');
  const fenBoard = fenParts[0];
  const fenColor = fenParts[1];
  const fenCastling = fenParts[2];
  let fenEp = fenParts[3];
  const fenCounters = fenParts.slice(4).join(' ');

  // Transform the en passant square
  if (fenEp && fenEp !== '-') {
    const map = notationMaps[mirrorState];
    const newFile = map[fenEp[0]] || fenEp[0];
    const newRank = map[fenEp[1]] || fenEp[1];
    fenEp = `${newFile}${newRank}`;
  }

  const fenRows = fenBoard.split('/');
  const fenBoardInverted = swapCase(fenBoard.split('').reverse().join(''));
  const fenBoardMirrored = fenRows.map(mirrorFenRow).join('/');
  const fenBoardMirroredInverted = swapCase(fenBoardMirrored.split('').reverse().join(''));
  const fenColorSwapped = fenColor === 'w' ? 'b' : 'w';

  const fenRestFixed = `${fenCastling} ${fenEp} ${fenCounters}`;

  switch (mirrorState) {
    case 'invert_mirror':
      return `${fenBoardMirroredInverted} ${fenColorSwapped} ${fenRestFixed}`;
    case 'invert':
      return `${fenBoardInverted} ${fenColorSwapped} ${fenRestFixed}`;
    case 'original_mirror':
      return `${fenBoardMirrored} ${fenColor} ${fenRestFixed}`;
    default:
      return fullFen;
  }
}

function swapCase(str: string): string {
  return str
    .split('')
    .map((ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()))
    .join('');
}

function mirrorComment(comment: string, mirrorState: MirrorState): string {
  const notationMap = notationMaps[mirrorState];
  const mirrorSq = (sq: string): string => {
    if (sq.length !== 2) return sq;
    return (notationMap[sq[0]] || sq[0]) + (notationMap[sq[1]] || sq[1]);
  };

  const sanRex =
    /\b(?:([KQNBR])?([a-h])?([1-8])?(x)?([a-h][1-8])(=[QNBR])?([+#])?|O-O(-O)?)(?!\w)/g;

  const mirroredText = comment.replace(
    sanRex,
    (
      match, // The full string matched (e.g., "Nxe4+")
      piece, // Group 1: [KQNBR] or undefined
      dFile, // Group 2: [a-h] or undefined
      dRank, // Group 3: [1-8] or undefined
      capture, // Group 4: 'x' or undefined
      targetSq, // Group 5: [a-h][1-8] or undefined (THIS IS WHAT WE WANT)
      prom, // Group 6: '=[QNBR]' or undefined
      check, // Group 7: '+' or '#' or undefined
      _qsCastle, // Group 8: '-O' or undefined (for Castling)
    ) => {
      // Edge Case: If it's a castling move (O-O or O-O-O), there is no target square.
      // We just return the match exactly as it was.
      if (!targetSq) return match;

      // Reconstruct the string using the original pieces, but run our function on the targetSq
      return (
        (piece || '') +
        (dFile || '') +
        (dRank || '') +
        (capture || '') +
        mirrorSq(targetSq) + // Swap the square
        (prom || '') +
        (check || '')
      );
    },
  );
  return mirroredText;
}

function mirrorMove(move: CustomPgnMove, mirrorState: MirrorState): void {
  const notationMap = notationMaps[mirrorState];

  // --- overloads for TypeGuarding ---
  // Overload 1
  function transform(val: string): string;
  // Overload 2
  function transform(val: undefined): undefined;

  function transform(val: string | undefined): string | undefined {
    if (val === undefined) return undefined;
    return val
      .split('')
      .map((char) => notationMap[char] || char)
      .join('');
  }

  move.notation.disc = move.notation.disc ?? transform(move.notation.disc);
  move.notation.col = transform(move.notation.col);
  move.notation.row = move.notation.row ?? transform(move.notation.row);
  move.notation.notation = transform(move.notation.notation) ?? move.notation.notation;

  if (move.notation.notation) {
    move.san = move.notation.notation;
  }
  // --- Mirroring embedded shapes and comments ---


  // A) Mirror Diagram Shapes (colorFields and colorArrows) and Diagram Comments
  if (move.commentDiag) {
    mirrorDiags(move.commentDiag, mirrorState);
    move.commentAfter = move.commentDiag.comment;
  }
  if (move.commentMove) move.commentMove = mirrorComment(move.commentMove, mirrorState);
}

export function mirrorPgnTree(
  moves: CustomPgnMove[],
  mirrorState: MirrorState,
  parentMove: CustomPgnMove | null = null,
): void {
  if (!moves || moves.length === 0) return;

  for (const move of moves) {
    if (move.variations) {
      move.variations.forEach((variation) => {
        mirrorPgnTree(variation, mirrorState, move);
      });
    }
  }

  let lastValidMoveNumber: number;
  const startsWithWhite = moves[0].turn === 'w';

  if (startsWithWhite) {
    // Case A: Sequence starts with White (e.g., "3. exd4 c4") -> "3... exd4 4. c4"
    moves.forEach((move, index) => {
      mirrorMove(move, mirrorState);
      if (move.turn === 'w') {
        move.turn = 'b';
        if (index === 0) {
          move.moveNumber!--;
          lastValidMoveNumber = move.moveNumber!;
        } else {
          delete (move as Partial<CustomPgnMove>).moveNumber;
        }
      } else {
        move.turn = 'w';
        move.moveNumber = lastValidMoveNumber + 1;
        lastValidMoveNumber = move.moveNumber!;
      }
    });
  } else {
    // Case B: Sequence starts with Black (e.g., "3... exd4 4. c4") -> "3. exd4 c4"
    lastValidMoveNumber = parentMove?.moveNumber ?? moves[0].moveNumber ?? 0;
    moves.forEach((move, index) => {
      mirrorMove(move, mirrorState);
      if (move.turn === 'b') {
        move.turn = 'w';
        if (move.moveNumber) {
          lastValidMoveNumber = move.moveNumber;
        } else {
          move.moveNumber = index === 0 ? lastValidMoveNumber : lastValidMoveNumber + 1;
          lastValidMoveNumber = move.moveNumber;
        }
      } else {
        move.turn = 'b';
        delete (move as Partial<CustomPgnMove>).moveNumber;
      }
    });
  }
}

export function mirrorDiags(diags: CustomGameComment, mirrorState: MirrorState): void {
  const notationMap = notationMaps[mirrorState];
  const isInverted = mirrorState.includes('invert');

  const mirrorSq = (sq: string): string => {
    if (sq.length !== 2) return sq;
    return (notationMap[sq[0]] || sq[0]) + (notationMap[sq[1]] || sq[1]);
  };

  if (diags.colorFields) {
    diags.colorFields = diags.colorFields.map((cf: string) =>
      cf.length === 3 ? cf[0] + mirrorSq(cf.substring(1)) : cf,
    );
  }

  if (diags.colorArrows) {
    diags.colorArrows = diags.colorArrows.map((ca: string) =>
      ca.length === 5 ? ca[0] + mirrorSq(ca.substring(1, 3)) + mirrorSq(ca.substring(3, 5)) : ca,
    );
  }

  if (diags.comment) {
    diags.comment = mirrorComment(diags.comment, mirrorState);
  }

  // Handle Eval inversion
  if (isInverted && typeof diags.eval === 'string') {
    diags.eval = diags.eval.replace(/^(#?)([+-]?)(.*)$/, (_match, prefix, sign, rest) => {
      if (sign === '+') return `${prefix}-${rest}`;
      if (sign === '-') return `${prefix}+${rest}`;
      // If sign is empty, safely prepend '-' without duplicating empty variables
      return `${prefix}-${rest}`;
    });
  }
}
