import { getPgnTagValue, isFen, NULL_MOVE, parsePGN, setPgnTag } from '$features/pgn/pgnParsing';
import { isLegalPosition, openPosition } from '$features/chessJs/positions';
import type { Move } from 'chess.js';
import type { Color as CgColor } from '@lichess-org/chessground/types';
import type { PgnPath } from '$Types/ChessStructs';

export interface PlaylistItem {
  id: string;                  // Unique tracking ID (e.g., Lichess chapter ID or UUID)
  section: string;             // Grouping folder (e.g., Study Name, "User Imports", "Puzzles")
  title: string;               // Explicit name (Chapter Name, White vs Black); '' when unnamed, see playlistTitles
  pgn: string;                 // Raw PGN string (only parsed when active)
  fen: string;                 // Thumbnail FEN
  curPath: PgnPath;            // Track Last Position
  lastMove: string[];          // Thumbnail last move
  existingCardCount?: number;  // Cached from Anki IPC query
  orientation?: CgColor;       // Side last shown at the bottom; set once it has been open
  cardOrd?: number;            // Anki cloze number of this flashcard (cloze notes), see assignCardOrds
}

const TERMINATION_RE = /(?:1-0|0-1|1\/2-1\/2|\*)\s*$/;

/**
 * Joins playlist chapters back into one multi-game PGN (the inverse of parseMultiPgn).
 * Every chapter is guaranteed a termination marker, because parseMultiPgn splits on it:
 * buildPgn only writes one when a Result tag exists, so without this an edited chapter
 * could merge into the next one on reload.
 */
export function joinPlaylistPgn(items: { pgn: string }[]): string {
  return items
    .map((item) => item.pgn.trim())
    .filter(Boolean)
    .map((pgn) => {
      if (TERMINATION_RE.test(pgn)) return pgn;
      // Header-only chapter: the terminator needs its own movetext section
      return pgn.endsWith(']') ? `${pgn}\n\n*` : `${pgn} *`;
    })
    .join('\n\n');
}

export const FLASHCARD_SECTION = 'Flashcards';

/**
 * Display names for every playlist item. Named items keep their title; unnamed ones get a
 * positional default that is never written to the PGN, so it stays correct through reorders,
 * deletes and moves between sections:
 *  - flashcards: "Card" on a Basic note; "Cloze N" on a Cloze note, where N is the card's
 *    Anki cloze number (cardOrd), or its position when no number is known (legacy notes)
 *  - other chapters of a card: "Chapter 1", "Chapter 2"... counted without the flashcards
 *  - plain imported games: "Game N"
 */
export function playlistTitles(
  items: Pick<PlaylistItem, 'section' | 'title' | 'cardOrd'>[],
  opts: { numberCards?: boolean; study?: boolean } = {},
): string[] {
  const cardCount = items.filter((item) => item.section === FLASHCARD_SECTION).length;
  const numberCards = opts.numberCards || cardCount > 1;
  const isStudy = opts.study ?? cardCount > 0;
  let cards = 0;
  let chapters = 0;

  return items.map((item, idx) => {
    if (item.section === FLASHCARD_SECTION) {
      cards++;
      if (item.title) return item.title;
      if (item.cardOrd) return `Cloze ${item.cardOrd}`;
      return numberCards ? `Cloze ${cards}` : 'Card';
    }
    chapters++;
    return item.title || (isStudy ? `Chapter ${chapters}` : `Game ${idx + 1}`);
  });
}

/** Puts a chapter in a section. The StudyName tag is what keeps it there once it is saved. */
export const placeChapter = (item: PlaylistItem, section: string): PlaylistItem => ({
  ...item,
  section,
  pgn: setPgnTag(item.pgn, 'StudyName', section),
});

/** What the chapters that aren't flashcards are called together */
export const studyNameOf = (items: Pick<PlaylistItem, 'section'>[]): string =>
  items.find((x) => x.section && x.section !== FLASHCARD_SECTION)?.section || 'Chapters';

/**
 * Applies what the note type asks of a note's chapters:
 *  - a position that can't occur in a game is never a flashcard, however it got there
 *  - a Basic note has exactly one flashcard: the first, or else the first chapter that can be
 *  - the cards of a Cloze note are numbered (see assignCardOrds)
 */
export function arrangeChapters(
  items: PlaylistItem[],
  note: { isCloze: boolean; isNewNote: boolean; highWater: number },
): { items: PlaylistItem[]; highWater: number } {
  const isCard = (item: PlaylistItem) => item.section === FLASHCARD_SECTION;
  const study = studyNameOf(items);
  let next = items.map((x) => (isCard(x) && hasIllegalStart(x.pgn) ? placeChapter(x, study) : x));

  if (!note.isCloze) {
    let card = next.findIndex(isCard);
    if (card === -1) card = next.findIndex((item) => !hasIllegalStart(item.pgn));
    next = next.map((item, i) => {
      if (isCard(item) === (i === card)) return item;
      return placeChapter(item, i === card ? FLASHCARD_SECTION : study);
    });
  }

  const numbering = !note.isCloze ? 'none' : note.isNewNote ? 'positional' : 'stable';
  return assignCardOrds(next, numbering, note.highWater);
}

/**
 * Reads which chapter each cloze card opens, as cloze number -> chapter index, from the
 * note's [ClozeMap "1:0,2:3"] tag, or failing that from the cloze field of older notes
 * ("{{c1::0}} {{c2::3}}").
 */
export function readClozeMap(rawPgn: string, clozeField?: string): Map<number, number> {
  const map = new Map<number, number>();
  const tag = getPgnTagValue(rawPgn, 'ClozeMap');
  if (tag) {
    for (const pair of String(tag).split(',')) {
      const [ord, idx] = pair.split(':').map((n) => parseInt(n, 10));
      if (ord > 0 && idx >= 0) map.set(ord, idx);
    }
  } else if (clozeField) {
    for (const m of clozeField.matchAll(/\{\{c(\d+)::(\d+)/g)) {
      map.set(parseInt(m[1], 10), parseInt(m[2], 10));
    }
  }
  return map;
}

/**
 * Keeps every flashcard chapter's cloze number (cardOrd) in order. Anki ties a card's review
 * history to its cloze number, so:
 *  - 'stable' (editing an existing note): a chapter keeps the number it has, wherever it is
 *    moved to. A new flashcard takes the next number above highWater, the highest number the
 *    note has used, so it can never pick up a removed card's history. A chapter moved to
 *    Context remembers its number in case it is moved back.
 *  - 'positional' (a new note): cards are simply numbered 1..n in sidebar order.
 *  - 'none' (Basic notes): no numbers.
 * Returns the same array when nothing changed.
 */
export function assignCardOrds<T extends Pick<PlaylistItem, 'section' | 'cardOrd'>>(
  items: T[],
  mode: 'stable' | 'positional' | 'none',
  highWater = 0,
): { items: T[]; highWater: number } {
  let position = 0;
  const taken = new Set<number>();
  let top = Math.max(highWater, ...items.map((item) => item.cardOrd ?? 0));

  const next = items.map((item) => {
    const isCard = item.section === FLASHCARD_SECTION;
    let ord: number | undefined;
    if (mode === 'positional') {
      ord = isCard ? ++position : undefined;
    } else if (mode === 'stable') {
      ord = item.cardOrd;
      if (isCard) {
        // No number yet, or one another card already holds: issue a fresh one
        if (!ord || taken.has(ord)) ord = ++top;
        taken.add(ord);
      }
    }
    return ord === item.cardOrd ? item : { ...item, cardOrd: ord };
  });

  const changed = next.some((item, i) => item !== items[i]);
  return { items: changed ? next : items, highWater: mode === 'stable' ? top : 0 };
}

/**
 * The note fields for a set of chapters: the PGN with its card pointer tag, and the cloze
 * field. Cloze notes get [ClozeMap "ord:idx,..."] and "{{c<ord>::<idx>}}" per flashcard;
 * Basic notes get [StartChapter "idx"] for their single flashcard.
 */
export function buildNoteFields(
  items: Pick<PlaylistItem, 'section' | 'cardOrd' | 'pgn'>[],
  isCloze: boolean,
): { pgn: string; clozeField: string; cardOrds: number[] } | null {
  const body = joinPlaylistPgn(items)
    .replace(/\[ClozeMap\s+".*?"\]\n?/g, '')
    .replace(/\[StartChapter\s+".*?"\]\n?/g, '');
  const cardIdxs = items.map((item, idx) => (item.section === FLASHCARD_SECTION ? idx : -1)).filter((idx) => idx !== -1);
  if (!body || cardIdxs.length === 0) return null;

  if (!isCloze) {
    return { pgn: `[StartChapter "${cardIdxs[0]}"]\n${body}`, clozeField: String(cardIdxs[0]), cardOrds: [] };
  }

  // Any card still without a number (the sidebar normally assigns them) gets the next free one
  let top = Math.max(0, ...items.map((item) => item.cardOrd ?? 0));
  const cards = cardIdxs
    .map((idx) => ({ idx, ord: items[idx].cardOrd || ++top }))
    .sort((a, b) => a.ord - b.ord);

  return {
    pgn: `[ClozeMap "${cards.map((c) => `${c.ord}:${c.idx}`).join(',')}"]\n${body}`,
    clozeField: cards.map((c) => `{{c${c.ord}::${c.idx}}}`).join(' '),
    cardOrds: cards.map((c) => c.ord),
  };
}

/** True when a PGN has at least one move (ignoring tags, comments and the result marker) */
export function pgnHasMoves(pgn: string): boolean {
  const movetext = pgn
    .replace(/^\s*\[[^\]\n]*\]\s*$/gm, '') // tag pairs
    .replace(/\{[^}]*\}/g, '') // comments
    .replace(/(?:1-0|0-1|1\/2-1\/2|\*)\s*$/, ''); // result
  return /[a-zA-Z]/.test(movetext);
}

/** True when a PGN starts from an illegal position: fine to read, but not as a flashcard */
export function hasIllegalStart(pgn: string): boolean {
  const fen = getPgnTagValue(pgn, 'FEN');
  return typeof fen === 'string' && !isLegalPosition(fen);
}

/** Marks a chapter that is played against the engine in review instead of having moves */
export const ENGINE_CARD_TAG = 'EngineCard';

export const isEngineChapter = (pgn: string) => getPgnTagValue(pgn, ENGINE_CARD_TAG) === true;

/** True when a card's chapter is an engine card: marked in the editor, or a bare FEN as the PGN */
export function opensEngineCard(rawPgn: string, chapterIdx: number): boolean {
  if (isFen(rawPgn)) return true;
  if (!rawPgn.includes(`[${ENGINE_CARD_TAG} `)) return false;
  const games = splitGames(rawPgn);
  return isEngineChapter(games[Math.min(Math.max(0, chapterIdx), games.length - 1)] ?? '');
}

type TagGetter = (tag: string) => string | null | undefined;

const isValidPlayer = (name: string) =>
  name !== '?' && name.toLowerCase() !== 'white' && name.toLowerCase() !== 'black';

/**
 * Single source of truth for how a game's tags map to its sidebar grouping (section)
 * and display name (title). Used at parse time and when tags are edited live.
 * The title is '' when the tags don't name the game; playlistTitles supplies the default.
 */
export function derivePlaylistMeta(
  getTag: TagGetter,
  defaultSection = 'Imported Games',
): { section: string; title: string } {
  const studyName = getTag('StudyName');
  const event = getTag('Event');
  const chapter = getTag('ChapterName');
  const white = getTag('White') || '?';
  const black = getTag('Black') || '?';
  const fallbackTitle = '';

  if (studyName) {
    return { section: studyName, title: chapter || fallbackTitle };
  }
  if (isValidPlayer(white) && isValidPlayer(black)) {
    return { section: `${white} vs ${black}`, title: event || fallbackTitle };
  }
  return {
    section: event || defaultSection,
    title: chapter ? chapter : isValidPlayer(white) ? `${white} vs ${black}` : fallbackTitle,
  };
}

/**
 * The position at the end of a PGN's main line, with its last move, for thumbnails. Read with
 * the editor's parser: chess.js rejects a comment followed by a variation, which annotated
 * studies are full of. Stops at the last move that can be played.
 */
export function finalPosition(pgn: string): { fen: string; lastMove: string[] } {
  const { parsedPgn, error } = parsePGN(pgn);
  if (error) return { fen: 'start', lastMove: [] };

  let last: Move | undefined;
  let chess = openPosition();
  try {
    const setup = parsedPgn.tags?.FEN; // set for a bare FEN too
    if (setup) chess = openPosition(String(setup));
    for (const move of parsedPgn.moves) last = chess.move(move.notation.notation);
  } catch {
    // An illegal move or unreadable starting position: keep what was reached
  }
  return { fen: chess.fen(), lastMove: last && last.san !== NULL_MOVE ? [last.from, last.to] : [] };
}

/** Splits on standard PGN game termination markers followed by newlines and any new PGN tag */
function splitGames(rawText: string): string[] {
  return rawText
    .split(/(?<=(?:1-0|0-1|1\/2-1\/2|\*)\s*)\r?\n+(?=\s*\[[a-zA-Z]+)/g)
    .map(g => g.trim())
    .filter(Boolean);
}

export function parseMultiPgn(rawText: string, defaultSection = 'Imported Games'): PlaylistItem[] {
  return splitGames(rawText).map((pgn) => {
    const { fen, lastMove } = finalPosition(pgn);

    // Guarantee a strictly unique ID for Svelte DOM tracking to prevent D&D reconciliation bugs
    const uniqueId = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).substring(2, 15);

    const { section, title } = derivePlaylistMeta(
      (tag) => {
        // getPgnTagValue turns "true"/"false" into booleans; titles need the raw text
        const value = getPgnTagValue(pgn, tag);
        return value == null ? null : String(value);
      },
      defaultSection,
    );

    return {
      id: uniqueId,
      section,
      title,
      pgn,
      fen,
      curPath: [],
      lastMove
    };
  });
}
