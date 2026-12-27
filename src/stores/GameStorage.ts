/**
 * Handles Stored information we want to pass to 'Viewer' mode.
 * We use system storage to save data as it allows anki to share information
 * across Front and Back sides with refreshed DOM (old ankidroid reviewer)
 */

import type { PgnPath, PuzzleScored } from '$Types/ChessStructs';
import type { MirrorState } from '$features/pgn/mirror';

export type GameStorageKey =
  | 'chess_card_id'
  | 'chess_puzzle_score'
  | 'chess_flipPgnBool'
  | 'chess_randOrientBool'
  | 'chess_mirrorState'
  | 'chess_pgnPath'
  | 'chess_aiPgn'
  | 'chess_rootMoves'
  | 'chess_clock';

export class GameStorage {
  #enabled: boolean;

  constructor(
    enabled = true
    ) {
    this.#enabled = enabled;
  }

  get puzzleScore(): PuzzleScored | null {
    return (this.get('chess_puzzle_score') as PuzzleScored | undefined) ?? null;
  }

  get flipPgnBool(): boolean {
    // Study mode is always false, so the back side can't go by the setting alone.
    return this.get('chess_flipPgnBool') === 'true';
  }

  get orientBool(): boolean {
    // Random orientation option.
    return this.get('chess_randOrientBool') === 'true';
  }

  get mirrorState(): MirrorState {
    return (this.get('chess_mirrorState') as MirrorState | null | undefined) ?? 'original';
  }

  get storedPath(): PgnPath {
    let storedPath: PgnPath = [];
    const storedPathStr = this.get('chess_pgnPath');
    if (storedPathStr) {
      // Map over the string array and convert numeric strings to actual numbers
      storedPath = storedPathStr
        ? (storedPathStr
            .split(',')
            .map((step) => (isNaN(Number(step)) ? step : Number(step))) as PgnPath)
        : [];
    }
    return storedPath;
  }

  /** Time left (ms) when a timed puzzle ended, for the back side; null if it wasn't timed */
  get finishedClock(): number | null {
    const value = this.get('chess_clock');
    if (value == null || value === '') return null;
    const ms = Number(value);
    return Number.isFinite(ms) ? ms : null;
  }

  get aiPgn(): string | undefined {
    return this.get('chess_aiPgn') ?? undefined;
  }

  get storedMoves(): string | undefined {
    return this.get('chess_rootMoves') ?? undefined;
  }

  get(key: GameStorageKey) {
    if (!this.#enabled) return undefined;
    return sessionStorage.getItem(key);
  }

  set(key: string, value: string) {
    if (this.#enabled) sessionStorage.setItem(key, value);
  }

  #remove(key: string) {
    if (!this.#enabled) return;
    if (this.#enabled) sessionStorage.removeItem(key);
  }

  clearGame() {
    if (!this.#enabled) return;
    [
      'chess_card_id',
      'chess_puzzle_score',
      'chess_randOrientBool',
      'chess_flipPgnBool',
      'chess_mirrorState',
      'chess_pgnPath',
      'chess_aiPgn',
      'chess_rootMoves',
      'chess_clock',
    ].forEach((k) => this.#remove(k));
  }
}
