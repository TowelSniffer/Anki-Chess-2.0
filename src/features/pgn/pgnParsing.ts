import type { CustomPgnGame, CustomPgnMove } from '$Types/ChessStructs';
import { DEFAULT_POSITION } from 'chess.js';
import { openPosition } from '$features/chessJs/positions';
import { parse } from '@mliebelt/pgn-parser';

interface ParsedObject {
  parsedPgn: CustomPgnGame;
  error?: string;
}

export const isFen = (str: string | undefined | null) =>
  /^\s*([rnbqkbnrPNBRQK0-8]+\/){7}[rnbqkbnrPNBRQK0-8]+\s+[bw]/i.test(str || '');

/*
 * Some sources (ChessBase, Lichess copies...) write castling with zeros (0-0, 0-0-0),
 * which the PGN parser rejects. Only tokens standing as a move are converted, so
 * results like 1-0 / 0-1 are left untouched. (No lookbehind: unsupported on older iOS.)
 */
export const normalizeCastling = (pgn: string) =>
  pgn.replace(/(^|[\s.(])0-0(-0)?(?=$|[\s)+#!?])/gm, (_, prefix, long) =>
    `${prefix}O-O${long ? '-O' : ''}`,
  );

/** Text for a tag pair's value: quotes and backslashes are escaped there */
export const escapeTag = (value: string) => value.replace(/["\\]/g, '\\$&');

/** A tag value between its quotes, which can hold escaped quotes */
const TAG_VALUE = '(?:[^"\\\\]|\\\\.)';

/** Sets a tag pair in a PGN's header, replacing it if present */
export function setPgnTag(pgn: string, tag: string, value: string): string {
  const regex = new RegExp(`\\[${tag}\\s+"${TAG_VALUE}*"\\]`, 'i');
  const pair = `[${tag} "${escapeTag(value)}"]`;
  return regex.test(pgn) ? pgn.replace(regex, () => pair) : `${pair}\n${pgn}`;
}

/** A null move ("pass"), as chess.js and PGN files write it */
export const NULL_MOVE = '--';

export function getPgnTagValue(pgn: string, tagName: string): string | boolean | null {
    // Escapes special regex characters and looks for [_TagName "Value"]
    const escapedTag = tagName.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
    const regex = new RegExp(`\\[${escapedTag}\\s+"(${TAG_VALUE}+)"\\]`);
    const match = pgn.match(regex);

    if (!match) return null;

    // Convert "true"/"false" strings to actual booleans if applicable
    const value = match[1].replace(/\\(.)/g, '$1');
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;

    return value;
}

/**
 * Evals are text everywhere else, but the parser gives "0.3" as a number ("+0.3" as text).
 * It also calls a null move "Z0", which chess.js doesn't know.
 */
function tidyParsed(diag: { eval?: unknown } | undefined, moves: CustomPgnMove[] = []) {
  if (typeof diag?.eval === 'number') diag.eval = String(diag.eval);
  for (const move of moves) {
    if (move.notation.notation === 'Z0') move.notation.notation = NULL_MOVE;
    tidyParsed(move.commentDiag);
    for (const variation of move.variations ?? []) tidyParsed(undefined, variation);
  }
}

export function parsePGN(rawPgn: string): ParsedObject {
  /*
   * Here we validate PGN or FEN strings and
   */
  let pgnCheck = rawPgn;
  let errorMsg;
  let parsed;

  if (isFen(rawPgn)) {
    // Check if FEN iput for AI mode
    // Validate and wrap in minimal pgn structure (illegal positions are allowed for reading)
    let ok = true;
    try {
      openPosition(pgnCheck);
    } catch (e) {
      ok = false;
      errorMsg = e instanceof Error ? e.message : 'Invalid FEN';
      console.warn(errorMsg);
    }

    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const formattedDate = `${year}.${month}.${day}`;

    const fen = ok ? pgnCheck : DEFAULT_POSITION;
    const setup = pgnCheck ? `\n[SetUp "1"]` : '';
    pgnCheck = `[Date "${formattedDate}"]\n[FEN "${fen}"]${setup}\n\n*`;
  } else {
    pgnCheck = normalizeCastling(pgnCheck);
  }

  // Attempt parsing and log error
  try {
    parsed = parse(pgnCheck, { startRule: 'game' }) as unknown as CustomPgnGame;
    errorMsg = undefined; // Clear previous errors on success
  } catch (e) {
    const pgnFallback = `[Event "AI Practice"]\n[FEN "${DEFAULT_POSITION}"]\n[SetUp "1"]\n\n*`;
    parsed = parse(pgnFallback, { startRule: 'game' }) as unknown as CustomPgnGame;
    errorMsg = e instanceof Error ? e.message : 'Invalid PGN format';
    console.warn(errorMsg);
  }
  if (parsed) {
    tidyParsed(parsed.gameComment, parsed.moves);
    parsed.tags ??= {};
    parsed.tags.White = parsed.tags.White ?? 'White'
    parsed.tags.Black = parsed.tags.Black ?? 'Black';
  }


  return { parsedPgn: parsed, error: errorMsg };
}

export function classifyMove(prevEval: number, currEval: number): '$4' | '$2' | '$6' | '' {
  const prev = prevEval;
  const curr = 100 - currEval;

  // Calculate the evaluation loss for the player who made the move
  const loss = prev - curr;

  // Standard threshold values (can be adjusted to your preference)
  if (loss >= 25) return '$4';
  if (loss >= 14) return '$2';
  if (loss >= 5) return '$6';

  return '';
}
