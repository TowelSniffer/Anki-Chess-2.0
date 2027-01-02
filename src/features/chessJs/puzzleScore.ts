import type { PuzzleScored } from '$Types/ChessStructs';
import type { UserConfigOpts } from '$Types/UserConfig';

/** How an attempt at a puzzle is going */
export interface PuzzleAttempt {
  /** The last move of the line has been played */
  solved: boolean;
  /** Wrong moves in the whole attempt */
  mistakes: number;
  /** Wrong moves on the move being looked for now: what the handicap is about */
  mistakesOnMove: number;
  outOfTime: boolean;
}

export type ScoringRules = Pick<UserConfigOpts, 'handicap' | 'strictScoring' | 'timer'>;

/**
 * The score, or null while it can still go either way.
 *
 * - fail: more wrong moves on one move than the handicap forgives. With strict scoring, any
 *   wrong move at all, or running out of time.
 * - perfect: solved without a wrong move and in time, when the settings forgive either.
 * - pass: solved any other way.
 *
 * Playing a blunder marked in the PGN and asking for the solution fail the puzzle whatever the
 * settings: those go straight to GameStore.failPuzzle.
 */
export function scorePuzzle(attempt: PuzzleAttempt, rules: ScoringRules): PuzzleScored {
  const flawless = !attempt.mistakes && !attempt.outOfTime;

  if (attempt.mistakesOnMove > rules.handicap) return 'fail';
  if (rules.strictScoring && !flawless) return 'fail';
  if (!attempt.solved) return null;

  // Where nothing is forgiven every pass is flawless, so there is no better score to give
  const forgiving = !rules.strictScoring && (rules.handicap > 0 || rules.timer > 0);
  return flawless && forgiving ? 'perfect' : 'pass';
}
