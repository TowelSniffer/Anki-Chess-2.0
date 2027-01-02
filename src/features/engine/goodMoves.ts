/** An engine's score, from the side of whoever is to move */
export interface MoveScore {
  value: number; // centipawns, or moves until mate (negative: being mated)
  isMate: boolean;
}

/** Deep enough to trust any score */
const TRUSTED_DEPTH = 18;
/** Deep enough to rule out a move that is clearly worse */
const DISMISS_DEPTH = 14;

/**
 * Collects the moves of a position that are about as good as the best one.
 *
 * The moves are scored one at a time, best first, each time without the ones already found.
 * So the first to fall short ends it. When the best move mates, only mates as quick count.
 */
export class GoodMoves {
  #margin: number;
  #best: MoveScore | null = null;
  #found: { uci: string; score: MoveScore }[] = [];

  /** margin: how many centipawns a move may be worse than the best */
  constructor(margin: number) {
    this.#margin = margin;
  }

  /** Takes a move in when it is good enough. False when it isn't, and so neither are the rest. */
  add(uci: string, score: MoveScore): boolean {
    this.#best ??= score;
    if (!this.#isGoodEnough(score)) return false;
    // A later move can turn out better: engines aren't consistent from search to search
    if (isBetter(score, this.#best)) this.#best = score;
    this.#found.push({ uci, score });
    return true;
  }

  /** The moves that are still good enough, now that the best one is known */
  get found() {
    return this.#found.filter(
      ({ score }) => this.#isGoodEnough(score) && score.isMate === this.#best!.isMate,
    );
  }

  /** Whether the engine can stop: thinking longer wouldn't change if the move is good enough */
  isClear(score: MoveScore, depth: number): boolean {
    if (depth >= TRUSTED_DEPTH) return true;
    const best = this.#best;
    if (!best) return false;
    if (best.isMate && score.isMate && this.#isGoodEnough(score)) return true;
    if (depth < DISMISS_DEPTH) return false;

    if (!best.isMate) {
      return score.isMate ? score.value < 0 : score.value < best.value - this.#margin - 200;
    }
    if (!score.isMate) return best.value > 0 && score.value < 200; // no mate in sight
    return score.value > 0 === best.value > 0 && !this.#isGoodEnough(score); // a slower mate
  }

  #isGoodEnough({ value, isMate }: MoveScore): boolean {
    const best = this.#best!;
    if (!best.isMate) return isMate ? value > 0 : value >= best.value - this.#margin;
    // Quickest to mate, or slowest to be mated: both are the lowest number
    return isMate && value > 0 === best.value > 0 && value <= best.value;
  }
}

/** Only for scores that are good enough, so never a slower mate or a mate given up */
const isBetter = (score: MoveScore, best: MoveScore) =>
  score.isMate === best.isMate
    ? score.isMate
      ? score.value < best.value
      : score.value > best.value
    : score.isMate;
