/**
 * Moves that play themselves on a puzzle, one step after another: a wrong move taken back, the
 * answer shown, the opponent's reply. A step that isn't the last schedules the next one.
 *
 * The board doesn't take moves while isPlaying. That only says whether a step is still to come,
 * so there is no lock to remember to release, and stopping drops whatever was left.
 */
export class Playback {
  #timeout: ReturnType<typeof setTimeout> | null = null;
  #onEnd: () => void;

  /** onEnd is called after the last step, but not when the playback is stopped */
  constructor(onEnd: () => void) {
    this.#onEnd = onEnd;
  }

  get isPlaying() {
    return this.#timeout !== null;
  }

  /** Plays a step after a delay (ms), instead of any step still waiting */
  next(delay: number, step: () => void) {
    this.stop();
    this.#timeout = setTimeout(() => {
      this.#timeout = null;
      step();
      if (!this.isPlaying) this.#onEnd();
    }, delay);
  }

  stop() {
    if (this.#timeout !== null) clearTimeout(this.#timeout);
    this.#timeout = null;
  }
}
