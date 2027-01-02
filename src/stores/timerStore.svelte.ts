import type { UserConfigOpts } from '$Types/UserConfig';
import type { BoardModes } from '$Types/ChessStructs';

import { isPuzzleMode } from '$features/chessJs/boardModes';

export class TimerStore {
  // --- State ---
  isRunning = false;
  totalTime; // in ms (initial duration)
  remainingTime; // in ms
  // Controls if the board shows the timer gradient
  visible = $state(false);

  // --- Internal ---
  /** The countdown, and the animation that adds an increment: either can run without the other */
  #countdownFrame: number | null = null;
  #extendFrame: number | null = null;
  /** What the increment being added still has to add (ms) */
  #leftToAdd = 0;
  #lastTickTimestamp: number | null = null;

  #internalRemaining;
  #lastStateUpdate = 0;
  #getConfig: () => UserConfigOpts;
  #getBoardMode: () => BoardModes;
  #isOutOfTime = $state<boolean>(false);
  /** Called with the time left (ms) when a running clock is stopped for good: the puzzle
   *  was finished or given up, or the time ran out (0) */
  onFinish: ((remainingMs: number) => void) | null = null;
  /** Called when the time has run out, after onFinish */
  onTimeOut: (() => void) | null = null;

  constructor(
    getConfig: () => UserConfigOpts,
    getBoardMode: () => BoardModes,
  ) {
    this.#getConfig = getConfig;
    this.#getBoardMode = getBoardMode;
    this.totalTime = this.#config.timer;
    this.remainingTime = $state(this.#config.timer);
    this.#internalRemaining = this.#config.timer;
  }

  /*
   * GETTERS
   */

  get #config() { return this.#getConfig(); }

  get #boardMode() { return this.#getBoardMode(); }

  get #enabled() {
    return isPuzzleMode(this.#boardMode) && this.#config.timer > 0;
  }

  // Calculates the percentage (0% to 100%) for the CSS gradient
  get percent() {
    if (this.totalTime === 0) return 0;
    const p = 100 - (this.remainingTime / this.totalTime) * 100;
    return Math.min(Math.max(p, 0), 100);
  }

  get isOutOfTime() {
    return this.#enabled && this.#isOutOfTime;
  }

  // --- Actions ---

  /**
   * Initialize and start the timer
   * @param durationMs - Duration in milliseconds
   */
  start(durationMs: number = this.#config.timer) {
    if (!this.#enabled) return;

    this.#halt();

    // Reset totalTime to the initial duration requested
    this.totalTime = durationMs;
    this.remainingTime = durationMs;
    this.#internalRemaining = durationMs;

    this.visible = true;
    this.resume();
  }

  /** Stops the clock for good, and records where it stopped. See pause() for in between moves. */
  stop() {
    if (this.visible && this.#enabled) {
      this.#addTime(this.#leftToAdd);
      this.onFinish?.(this.#internalRemaining);
    }
    this.#halt();
  }

  pause() {
    this.isRunning = false;
    if (this.#countdownFrame !== null) cancelAnimationFrame(this.#countdownFrame);
    this.#countdownFrame = null;
    this.#lastTickTimestamp = null;
  }

  /** Does nothing once the clock has stopped for good */
  resume() {
    if (!this.#enabled || !this.visible || this.isRunning || this.#internalRemaining <= 0) return;
    this.isRunning = true;
    this.#countdownFrame = requestAnimationFrame((t) => this.#loop(t));
  }

  /** Smoothly adds time to the clock over (gameStore.aiDelayTime), whether it is running or not */
  extend(ms: number = this.#config.increment, duration: number = this.#config.animationTime + 100) {
    if (!this.#enabled || !this.visible) return;

    this.#addTime(this.#leftToAdd); // of an increment still being added
    this.#cancelExtend();
    this.#leftToAdd = ms;
    const startTime = performance.now();

    const animate = (now: number) => {
      // linear progress (0 to 1)
      const progress = Math.min(Math.max((now - startTime) / duration, 0), 1);
      const eased = 1 - Math.pow(1 - progress, 3); // Cubic Ease Out
      const left = ms * (1 - eased);
      this.#addTime(this.#leftToAdd - left);
      this.#leftToAdd = left;
      this.#showRemaining(now);

      this.#extendFrame = progress < 1 ? requestAnimationFrame(animate) : null;
      if (progress === 1) this.remainingTime = this.#internalRemaining;
    };

    this.#extendFrame = requestAnimationFrame(animate);
  }

  /** Clears the clock away: new card, back side, restart. Unlike stop(), not a finish. */
  reset() {
    this.#halt();
    this.#isOutOfTime = false;
    this.remainingTime = this.#config.timer;
    this.totalTime = this.#config.timer;
    this.#internalRemaining = this.#config.timer;
    this.#lastStateUpdate = 0;
  }

  destroy() {
    this.reset();
  }

  #halt() {
    this.pause();
    this.#cancelExtend();
    this.visible = false;
  }

  #cancelExtend() {
    if (this.#extendFrame !== null) cancelAnimationFrame(this.#extendFrame);
    this.#extendFrame = null;
    this.#leftToAdd = 0;
  }

  #addTime(ms: number) {
    this.#internalRemaining += ms;
    // The bar grows when there is more time than it started with
    this.totalTime = Math.max(this.totalTime, this.#internalRemaining);
  }

  /** Throttle Svelte reactivity updates to ~60fps (every 16ms) */
  #showRemaining(now: number) {
    if (now - this.#lastStateUpdate <= 16) return;
    this.remainingTime = this.#internalRemaining;
    this.#lastStateUpdate = now;
  }

  // --- Loop Logic ---
  #loop(timestamp: number) {
    if (!this.isRunning || !this.#enabled) return;

    const deltaTime = timestamp - (this.#lastTickTimestamp ?? timestamp);
    this.#lastTickTimestamp = timestamp;
    this.#internalRemaining = Math.max(0, this.#internalRemaining - deltaTime);
    this.#showRemaining(timestamp);

    if (this.#internalRemaining === 0) {
      this.remainingTime = 0; // Force exact final state
      this.stop();
      this.#isOutOfTime = true;
      this.onTimeOut?.();
    } else {
      this.#countdownFrame = requestAnimationFrame((t) => this.#loop(t));
    }
  }
}
