import lichessOpenings from '$assets/lichess_openings.json';

// Keyed by board FEN; typed as a record so it can be looked up with any FEN string
type OpeningEntry = (typeof lichessOpenings)[keyof typeof lichessOpenings];
const lichessBook = lichessOpenings as Record<string, OpeningEntry | undefined>;

/** The named opening that a position belongs to, if it is one */
export const openingAt = (fen: string) => lichessBook[fen.split(' ')[0]];

/** Lichess's page for an opening ("Grünfeld Defense" is Grunfeld_Defense there), or its index */
export function openingUrl(name?: string): string {
  const key = name
    ?.normalize('NFD') // accents become separate characters, which are then dropped
    .replace(/ /g, '_')
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return `https://lichess.org/opening${key ? `/${key}` : ''}`;
}
