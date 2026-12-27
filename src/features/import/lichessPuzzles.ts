import { Chess } from 'chess.js';

/**
 * Lichess puzzles for the import window: the theme list, the API calls, and turning a puzzle
 * into a PGN the template can play.
 */

/** A puzzle as the Lichess API returns it (/api/puzzle/{id}, /api/puzzle/batch/{angle}) */
export interface LichessPuzzle {
  game?: {
    id?: string;
    /** The game's moves in SAN, up to and including the opponent's move that sets the puzzle */
    pgn?: string;
    players?: { name?: string; color?: string; rating?: number }[];
  };
  puzzle: {
    id: string;
    rating?: number;
    /** Index in game.pgn of the opponent's last move */
    initialPly?: number;
    /** The moves to find (and the replies), in UCI */
    solution: string[];
    themes?: string[];
    /** The puzzle position, after the opponent's last move */
    fen?: string;
  };
}

/** An entry of the user's puzzle history (/api/puzzle/activity): no game, so no lead-in move */
export interface PuzzleActivityEntry {
  date: number;
  win: boolean;
  puzzle: LichessPuzzle['puzzle'];
}

export const PUZZLE_DIFFICULTIES = ['easiest', 'easier', 'normal', 'harder', 'hardest'] as const;
export type PuzzleDifficulty = (typeof PUZZLE_DIFFICULTIES)[number];

/** Lichess puzzle themes: [group, [key, name][]]. The key is the "angle" the API takes. */
export const PUZZLE_THEMES: [string, [string, string][]][] = [
  ['Recommended', [['mix', 'Healthy mix']]],
  [
    'Phases',
    [
      ['opening', 'Opening'],
      ['middlegame', 'Middlegame'],
      ['endgame', 'Endgame'],
      ['rookEndgame', 'Rook endgame'],
      ['bishopEndgame', 'Bishop endgame'],
      ['pawnEndgame', 'Pawn endgame'],
      ['knightEndgame', 'Knight endgame'],
      ['queenEndgame', 'Queen endgame'],
      ['queenRookEndgame', 'Queen and rook endgame'],
    ],
  ],
  [
    'Motifs',
    [
      ['advancedPawn', 'Advanced pawn'],
      ['attackingF2F7', 'Attacking f2 or f7'],
      ['capturingDefender', 'Capture the defender'],
      ['discoveredAttack', 'Discovered attack'],
      ['doubleCheck', 'Double check'],
      ['exposedKing', 'Exposed king'],
      ['fork', 'Fork'],
      ['hangingPiece', 'Hanging piece'],
      ['kingsideAttack', 'Kingside attack'],
      ['pin', 'Pin'],
      ['queensideAttack', 'Queenside attack'],
      ['sacrifice', 'Sacrifice'],
      ['skewer', 'Skewer'],
      ['trappedPiece', 'Trapped piece'],
    ],
  ],
  [
    'Advanced',
    [
      ['attraction', 'Attraction'],
      ['clearance', 'Clearance'],
      ['defensiveMove', 'Defensive move'],
      ['deflection', 'Deflection'],
      ['interference', 'Interference'],
      ['intermezzo', 'Intermezzo'],
      ['quietMove', 'Quiet move'],
      ['xRayAttack', 'X-Ray attack'],
      ['zugzwang', 'Zugzwang'],
    ],
  ],
  [
    'Mates',
    [
      ['mate', 'Checkmate'],
      ['mateIn1', 'Mate in 1'],
      ['mateIn2', 'Mate in 2'],
      ['mateIn3', 'Mate in 3'],
      ['mateIn4', 'Mate in 4'],
      ['mateIn5', 'Mate in 5 or more'],
      ['anastasiaMate', "Anastasia's mate"],
      ['arabianMate', 'Arabian mate'],
      ['backRankMate', 'Back rank mate'],
      ['bodenMate', "Boden's mate"],
      ['doubleBishopMate', 'Double bishop mate'],
      ['dovetailMate', 'Dovetail mate'],
      ['hookMate', 'Hook mate'],
      ['smotheredMate', 'Smothered mate'],
    ],
  ],
  [
    'Special moves',
    [
      ['castling', 'Castling'],
      ['enPassant', 'En passant'],
      ['promotion', 'Promotion'],
      ['underPromotion', 'Underpromotion'],
    ],
  ],
  [
    'Goals',
    [
      ['equality', 'Equality'],
      ['advantage', 'Advantage'],
      ['crushing', 'Crushing'],
    ],
  ],
  [
    'Lengths',
    [
      ['oneMove', 'One-move puzzle'],
      ['short', 'Short puzzle'],
      ['long', 'Long puzzle'],
      ['veryLong', 'Very long puzzle'],
    ],
  ],
  [
    'Origin',
    [
      ['master', 'Master games'],
      ['masterVsMaster', 'Master vs Master games'],
      ['superGM', 'Super GM games'],
    ],
  ],
];

const THEME_NAMES = new Map(PUZZLE_THEMES.flatMap(([, themes]) => themes));

/** "mateIn2" -> "Mate in 2"; unknown keys are spaced out ("someNewTheme" -> "Some new theme") */
export function themeName(key: string): string {
  const known = THEME_NAMES.get(key);
  if (known) return known;
  const spaced = key.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The API "angle" for an opening name as Lichess writes it:
 * "Sicilian Defense: Najdorf Variation" -> "Sicilian_Defense_Najdorf_Variation"
 */
export function openingAngle(name: string): string {
  return name
    .trim()
    // Lichess's keys have no accents: "Grünfeld Defense" -> "Grunfeld_Defense"
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[:,.'’]/g, '')
    .replace(/\s+/g, '_');
}

/** Puzzle ids from pasted text: lichess.org/training/<id> links, or bare ids separated by spaces */
export function parsePuzzleIds(text: string): string[] {
  const ids = new Set<string>();
  for (const token of text.split(/[\s,;]+/).filter(Boolean)) {
    const link = token.match(/lichess\.org\/training\/(?:[A-Za-z]+\/)?([A-Za-z0-9]{5})(?:[/?#]|$)/);
    if (link) ids.add(link[1]);
    else if (/^[A-Za-z0-9]{5}$/.test(token)) ids.add(token);
  }
  return [...ids];
}

/** The id stored in a puzzle's PGN ([AnkiChessId]), used to spot puzzles already imported */
export const puzzleCardId = (puzzleId: string) => `lichess-puzzle-${puzzleId}`;

const escapeTag = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * The position the user solves from, with the opponent's last move, for the thumbnail. Theme,
 * opening and id results only bring the game, so it is played up to the puzzle.
 */
export function puzzlePosition({ puzzle, game }: LichessPuzzle): { fen: string; lastMove: string[] } {
  if (puzzle.fen) return { fen: puzzle.fen, lastMove: [] };
  const sans = (game?.pgn ?? '').split(/\s+/).filter(Boolean);
  try {
    const chess = new Chess();
    for (const san of sans.slice(0, (puzzle.initialPly ?? sans.length) + 1)) chess.move(san);
    const last = chess.history({ verbose: true }).at(-1);
    return { fen: chess.fen(), lastMove: last ? [last.from, last.to] : [] };
  } catch {
    return { fen: 'start', lastMove: [] };
  }
}

/**
 * The PGN for a puzzle.
 *  - leadIn (for note types with Flip PGN on): starts one move earlier and has the opponent's
 *    last move as its first move, which the card plays for the user.
 *  - otherwise: starts from the puzzle position, with the user to move.
 * A puzzle that came without its game (a history entry) always starts from the puzzle position.
 * Throws if the puzzle's moves can't be read.
 */
export function buildPuzzlePgn(data: LichessPuzzle, leadIn: boolean, extraTags: Record<string, string> = {}): string {
  const { puzzle, game } = data;
  const sans = (game?.pgn ?? '').split(/\s+/).filter(Boolean);
  const ply = puzzle.initialPly;

  // Position before the opponent's last move, when the game is known
  const before = new Chess();
  let lastSan: string | null = null;
  if (sans.length > 0 && ply != null && ply < sans.length) {
    for (const san of sans.slice(0, ply)) before.move(san);
    lastSan = sans[ply];
  } else if (puzzle.fen) {
    before.load(puzzle.fen);
  } else {
    throw new Error(`Puzzle ${puzzle.id} has no position.`);
  }
  if (lastSan && !leadIn) {
    before.move(lastSan);
    lastSan = null;
  }

  const line = new Chess(before.fen());
  if (lastSan) line.move(lastSan);
  for (const uci of puzzle.solution) {
    line.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4, 5) || undefined });
  }

  // chess.js writes the move numbers (including "40... Rc1+" for a black first move)
  // (it also ends the moves with the result marker, which is added back below)
  const movetext = (line.pgn().split(/\n\s*\n/).pop() ?? '')
    .replace(/\s*(\*|1-0|0-1|1\/2-1\/2)\s*$/, '')
    .replace(/(\d+)\. \.\.\./g, '$1...')
    .trim();

  const player = (color: string) => game?.players?.find((p) => p.color === color);
  const tags: Record<string, string | undefined> = {
    Event: `Lichess puzzle ${puzzle.id}`,
    Site: `https://lichess.org/training/${puzzle.id}`,
    White: player('white')?.name,
    Black: player('black')?.name,
    WhiteElo: player('white')?.rating ? String(player('white')!.rating) : undefined,
    BlackElo: player('black')?.rating ? String(player('black')!.rating) : undefined,
    ChapterName: `Puzzle ${puzzle.id}${puzzle.rating ? ` (${puzzle.rating})` : ''}`,
    PuzzleThemes: puzzle.themes?.join(' '),
    AnkiChessId: puzzleCardId(puzzle.id),
    ...extraTags,
    SetUp: '1',
    FEN: before.fen(),
  };

  const header = Object.entries(tags)
    .filter(([, value]) => value)
    .map(([key, value]) => `[${key} "${escapeTag(value!)}"]`)
    .join('\n');

  return `${header}\n\n${movetext ? `${movetext} ` : ''}*`;
}

// ------------------------------------------------------------------ API

const API = 'https://lichess.org/api';

function auth(token: string): Record<string, string> {
  return token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {};
}

async function check(res: Response, what: string): Promise<Response> {
  if (res.ok) return res;
  if (res.status === 429) throw new Error('Lichess is limiting requests: wait a minute and try again.');
  if (res.status === 401) throw new Error('Lichess needs a valid token for this. Add or check your token (below).');
  if (res.status === 404) throw new Error(`${what} not found.`);
  throw new Error(`${what}: request failed (${res.status}).`);
}

/** Up to nb puzzles for a theme or opening angle. With a token they suit the user's rating. */
export async function fetchPuzzleBatch(
  angle: string,
  nb: number,
  difficulty: PuzzleDifficulty,
  token: string,
): Promise<LichessPuzzle[]> {
  const params = new URLSearchParams({ nb: String(nb), difficulty });
  const res = await check(
    await fetch(`${API}/puzzle/batch/${encodeURIComponent(angle)}?${params}`, { headers: auth(token) }),
    'Puzzles for that theme or opening',
  );
  return ((await res.json()).puzzles ?? []) as LichessPuzzle[];
}

export async function fetchPuzzle(id: string, token: string): Promise<LichessPuzzle> {
  const res = await check(await fetch(`${API}/puzzle/${encodeURIComponent(id)}`, { headers: auth(token) }), `Puzzle ${id}`);
  return (await res.json()) as LichessPuzzle;
}

/** The user's latest puzzles, newest first, each once (needs a token with puzzle:read) */
export async function fetchPuzzleActivity(max: number, token: string): Promise<PuzzleActivityEntry[]> {
  const res = await check(
    await fetch(`${API}/puzzle/activity?max=${max}`, {
      headers: { Accept: 'application/x-ndjson', ...auth(token) },
    }),
    'Puzzle history',
  );
  const seen = new Set<string>();
  const entries: PuzzleActivityEntry[] = [];
  for (const line of (await res.text()).split('\n')) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as PuzzleActivityEntry;
    if (!entry.puzzle?.id || seen.has(entry.puzzle.id)) continue;
    seen.add(entry.puzzle.id);
    entries.push(entry);
  }
  return entries;
}
