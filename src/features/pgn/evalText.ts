/** The winning chance (0-100) of the side a centipawn score is for */
export function winChance(centipawns: number): number {
  return 100 / (1 + Math.pow(10, -centipawns / 400));
}

/** White's winning chance (0-100) for an [%eval] comment in a PGN. Null when it doesn't have one. */
export function savedWinChance(raw: string | number | null | undefined): number | null {
  const saved = readEval(raw);
  if (!saved) return null;
  if (saved.text.startsWith('#')) return saved.side === 'w' ? 100 : 0;
  return winChance(parseFloat(String(raw)) * 100);
}

export interface EvalText {
  text: string; // "+0.35", "-12.4", "#3", "#-3": from White's side, as in PGN [%eval] comments
  side: 'w' | 'b' | null; // who is better, null when level
}

/** A score from White's side (centipawns, or moves until mate) as PGN [%eval] comments write it */
export function writeEval(score: number, isMate: boolean): string {
  if (isMate) return `#${score}`;
  return `${score > 0 ? '+' : ''}${(score / 100).toFixed(2)}`;
}

/** Tidies an evaluation for display: PGNs write them in several ways ("0.3", "+0.30", "#+3") */
export function readEval(raw: string | number | null | undefined): EvalText | null {
  const value = String(raw ?? '').trim(); // the PGN parser gives plain numbers as numbers
  if (!value) return null;

  const mate = value.match(/^#\s*([+-]?)(\d+)/);
  if (mate) {
    const black = mate[1] === '-';
    return { text: `#${black ? '-' : ''}${mate[2]}`, side: black ? 'b' : 'w' };
  }

  const pawns = parseFloat(value);
  if (!Number.isFinite(pawns)) return null;
  const size = Math.abs(pawns).toFixed(Math.abs(pawns) >= 10 ? 1 : 2);
  if (Number(size) === 0) return { text: '0.00', side: null };
  return { text: `${pawns > 0 ? '+' : '-'}${size}`, side: pawns > 0 ? 'w' : 'b' };
}
