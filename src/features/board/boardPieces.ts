import type { Api } from '@lichess-org/chessground/api';
import type { Key, Piece } from '@lichess-org/chessground/types';
import type { CustomPgnMove } from '$Types/ChessStructs';

/** How the board got to a new position. 'same' when the pieces were already there. */
export type BoardChange = 'forward' | 'back' | 'jump' | 'same';

/** Same pieces and side to move: FENs of one position can differ in the move counters */
const samePosition = (a: string, b: string) =>
  a.split(' ', 2).join(' ') === b.split(' ', 2).join(' ');

/**
 * Moves the pieces on the board. Everything that changes the position goes through here, except
 * what Chessground does by itself when the user moves, and setting up a position (BoardEditor).
 *
 * - snapTo: the position is simply there (loading, deleting moves)
 * - slideTo: the pieces slide to their new squares
 * - follow: for going through the game. A step forward or back looks like the move it is.
 */
export class BoardPieces {
  #getBoard: () => Api | undefined;
  #getAnimationTime: () => number;
  /** The position last put on the board, and the move that led to it */
  #shown: { fen: string; move: CustomPgnMove | null } = { fen: '', move: null };
  /** Waiting to turn a pawn that is sliding to the last rank into its new piece */
  #promotion: ReturnType<typeof setTimeout> | null = null;

  constructor(getBoard: () => Api | undefined, getAnimationTime: () => number) {
    this.#getBoard = getBoard;
    this.#getAnimationTime = getAnimationTime;
  }

  snapTo(fen: string, move: CustomPgnMove | null = null) {
    this.#show(fen, move);
    const board = this.#getBoard();
    if (!board) return;
    const { enabled } = board.state.animation;
    board.set({ fen, animation: { enabled: false } });
    board.set({ animation: { enabled } });
  }

  slideTo(fen: string, move: CustomPgnMove | null = null) {
    this.#show(fen, move);
    this.#getBoard()?.set({ fen });
  }

  /** Shows a move before it is played: a pawn whose new piece is still being picked */
  preview(from: Key, to: Key) {
    this.#getBoard()?.move(from, to); // nothing happens when the user moved it there already
  }

  /** Goes to a position in the game, from whichever one is on the board */
  follow(fen: string, move: CustomPgnMove | null): BoardChange {
    const from = this.#shown;
    if (samePosition(from.fen, fen)) {
      this.#show(fen, move);
      return 'same';
    }
    if (move && samePosition(from.fen, move.before)) {
      // A promotion still under way has its pawn on the board, not the piece this may be about
      if (this.#promotion !== null) this.snapTo(from.fen, from.move);
      this.#stepForward(move);
      return 'forward';
    }
    if (from.move?.promotion && samePosition(from.move.before, fen)) {
      // Turn the piece back into a pawn, which can then slide back
      this.#setPieces([from.move.to, pawn(from.move)]);
    }
    const isStepBack = !!from.move && samePosition(from.move.before, fen);
    this.slideTo(fen, move);
    return isStepBack ? 'back' : 'jump';
  }

  /** When the user made the move on the board, the pieces are there already: nothing slides */
  #stepForward(move: CustomPgnMove) {
    if (move.promotion) {
      this.#show(move.after, move);
      this.#setPieces([move.from, undefined], [move.to, pawn(move)]);
      this.#promotion = setTimeout(() => this.slideTo(move.after, move), this.#getAnimationTime());
      return;
    }
    this.#getBoard()?.move(move.from, move.to);
    if (move.flags.includes('e')) {
      this.snapTo(move.after, move); // Chessground leaves the captured pawn
    } else {
      this.#show(move.after, move);
    }
  }

  #setPieces(...pieces: [Key, Piece | undefined][]) {
    this.#getBoard()?.setPieces(new Map(pieces));
  }

  #show(fen: string, move: CustomPgnMove | null) {
    if (this.#promotion !== null) clearTimeout(this.#promotion);
    this.#promotion = null;
    this.#shown = { fen, move };
  }
}

const pawn = (move: CustomPgnMove): Piece => ({
  role: 'pawn',
  color: move.turn === 'w' ? 'white' : 'black',
});
