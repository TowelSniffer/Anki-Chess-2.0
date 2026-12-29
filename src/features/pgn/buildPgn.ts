import { DEFAULT_POSITION } from 'chess.js';
import type { CustomPgnGame, CustomPgnMove, CustomGameComment } from '$Types/ChessStructs';
import { customNags } from '$features/pgn/nags';
import { escapeTag } from '$features/pgn/pgnParsing';

// What formatComment writes itself. Any other command in a comment is kept as it was
const KNOWN_DIAGS = ['comment', 'colorFields', 'colorArrows', 'eval', 'clk', 'egt', 'emt', 'mct'];

function formatNags(nags: string[] | undefined): string {
  if (!nags || nags.length === 0) return '';
  const filteredNags = nags.filter((nag) => !customNags.includes(nag));
  if (filteredNags.length === 0) return '';

  return ' ' + filteredNags.join(' ');
}

function formatComment(comment: string | undefined, diag: CustomGameComment | undefined): string {
  const parts: string[] = [];

  if (comment) parts.push(comment);

  if (diag) {
    if (diag.colorFields?.length) parts.push(`[%csl ${diag.colorFields.join(', ')}]`);
    if (diag.colorArrows?.length) parts.push(`[%cal ${diag.colorArrows.join(', ')}]`);
    if (diag.eval) parts.push(`[%eval ${diag.eval}]`);
    if (diag.clk) parts.push(`[%clk ${diag.clk}]`);
    if (diag.egt) parts.push(`[%egt ${diag.egt}]`);
    if (diag.emt) parts.push(`[%emt ${diag.emt}]`);
    if (diag.mct) parts.push(`[%mct ${diag.mct}]`);
    for (const [key, value] of Object.entries(diag)) {
      // Names starting with _ are the template's own notes on a move (see CustomDiags)
      if (KNOWN_DIAGS.includes(key) || key[0] === '_') continue;
      if (typeof value === 'string' || typeof value === 'number') parts.push(`[%${key} ${value}]`);
    }
  }

  if (parts.length === 0) return '';

  return ` {${parts.join(' ')}}`;
}

function traverseMoves(moves: CustomPgnMove[], _isVariation = false): string {
  let result = '';

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];

    if (move.commentMove) {
      result += `{${move.commentMove}} `;
    }

    // Add move number
    if (move.turn === 'w' || i === 0) {
      result += `${move.moveNumber}${move.turn === 'w' ? '.' : '...'} `;
    }

    // Add move notation
    result += `${move.notation.notation}`;

    // Add NAGs
    result += formatNags(move.nag);

    // Add Comment
    result += formatComment(move.commentAfter, move.commentDiag);

    // Add Variations
    if (move.variations && move.variations.length > 0) {
      for (const variation of move.variations) {
        result += ` (${traverseMoves(variation, true)}) `;
      }

      // If we are back on the main line after variations, we reprint the move number
      // for clarity if it's black's turn
      if (i < moves.length - 1 && moves[i + 1].turn === 'b') {
        result += `${moves[i].moveNumber}... `;
      }
    } else {
      result += ' ';
    }
  }

  return result.trim();
}

// These belong to the note or chapter a position is taken from, not to the new chapter: which
// chapter each card opens, and whether it is an engine card
const NOT_COPIED_TAGS = ['ClozeMap', 'StartChapter', 'EngineCard'];

export function buildPositionPgn(game: CustomPgnGame, fen: string): string {
  // Build a PGN string with setup fen and no moves
  let pgn = '';
  if (game.tags) {
    for (const [key, rawValue] of Object.entries(game.tags)) {
      // Skip existing FEN/SetUp to avoid conflicts, and skip internal tags
      if (key === 'FEN' || key === 'SetUp' || key[0] === '_' || NOT_COPIED_TAGS.includes(key)) continue;

      const value = typeof rawValue === 'object' ? rawValue?.value : rawValue;
      if (value && typeof value === 'string') {
        pgn += `[${key} "${escapeTag(value)}"]\n`;
      }
    }
  }

  if (fen !== DEFAULT_POSITION) {
    // Inject the custom start position
    pgn += `[SetUp "1"]\n`;
    pgn += `[FEN "${fen}"]\n\n`;
  }

  pgn += '*';

  return pgn.trim();
}

export function buildMovePgn(game: CustomPgnGame, move: CustomPgnMove): string {
  // Build a PGN string with setup fen and last move
  let pgn = `[_Flip "true"]\n`;

  if (game.tags) {
    for (const [key, rawValue] of Object.entries(game.tags)) {
      // Skip existing FEN/SetUp to avoid conflicts, and skip internal tags
      if (key === 'FEN' || key === 'SetUp' || key[0] === '_' || NOT_COPIED_TAGS.includes(key)) continue;

      const value = typeof rawValue === 'object' ? rawValue?.value : rawValue;
      if (value && typeof value === 'string') {
        pgn += `[${key} "${escapeTag(value)}"]\n`;
      }
    }
  }

  // Inject the custom start position
  pgn += `[SetUp "1"]\n`;
  pgn += `[FEN "${move.before}"]\n\n`;

  // Format move notation
  const indicator = move.turn === 'w' ? '.' : '...';
  pgn += `${move.moveNumber}${indicator} ${move.notation.notation}`;

  // Preserve the result if one exists
  if (game.tags?.Result) {
    pgn += ` ${game.tags.Result}`;
  }

  return pgn.trim();
}

export function buildPgn(game: CustomPgnGame): string {
  /**
   * Build a PGN string from the current CustomPgnGame object.
   * NOTE: With Mirror when we use to to save it will save the mirrored PGN
   * though this is fine for now,
   */

  let pgn = '';

  // Format Tags
  if (game.tags) {
    for (const [key, rawValue] of Object.entries(game.tags)) {
      // Extract value if it's an object like Date
      const value = typeof rawValue === 'object' ? rawValue?.value : rawValue;

      if (key[0] !== '_' && value && typeof value === 'string') {
        pgn += `[${key} "${escapeTag(value)}"]\n`;
      }
    }
    pgn += '\n';
  }

  // Format Root Game Comment
  if (game.gameComment) {
    const gameComment = formatComment(game.gameComment?.comment, game.gameComment).trim();
    if (gameComment) pgn += `${gameComment}\n`;
  }

  // Format Moves and apply line wrapping (80 char limit)
  if (game.moves && game.moves.length > 0) {
    let rawMoves = traverseMoves(game.moves);

    // Append Result Tag before wrapping so it stays inline
    if (game.tags?.Result) {
      rawMoves += ` ${game.tags.Result}`;
    }

    const tokens = rawMoves.split(/\s+/);
    let currentLine = '';

    for (const token of tokens) {
      // 80 characters is the standard PGN line limit
      if (currentLine.length + token.length + 1 > 80) {
        pgn += currentLine + '\n';
        currentLine = token;
      } else {
        currentLine = currentLine ? `${currentLine} ${token}` : token;
      }
    }
    if (currentLine) pgn += currentLine;
  } else if (game.tags?.Result) {
    // Fallback if there are no moves but there is a result
    pgn += game.tags.Result;
  }

  return pgn.trim();
}
