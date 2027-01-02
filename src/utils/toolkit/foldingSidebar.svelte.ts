import { MediaQuery } from 'svelte/reactivity';

/**
 * The sidebar of the settings and help windows. On a tall screen it folds away: with its arrow,
 * by swiping, or by choosing a tab. On a wide one it is always open.
 */
export class FoldingSidebar {
  #tall = new MediaQuery('orientation: portrait');
  /** Folded at first, and again each time the screen is turned */
  #isFolded = $derived(this.#tall.current);
  #touchStartX = 0;

  get canFold() {
    return this.#tall.current;
  }

  get isFolded() {
    return this.canFold && this.#isFolded;
  }

  fold = () => (this.#isFolded = true);
  unfold = () => (this.#isFolded = false);
  toggle = () => (this.#isFolded = !this.#isFolded);

  // A mouse over the folded sidebar opens it for as long as it is there
  onpointerenter = (e: PointerEvent) => e.pointerType === 'mouse' && this.unfold();
  onpointerleave = (e: PointerEvent) => e.pointerType === 'mouse' && this.fold();

  ontouchstart = (e: TouchEvent) => (this.#touchStartX = e.changedTouches[0].screenX);
  ontouchend = (e: TouchEvent) => {
    const swiped = e.changedTouches[0].screenX - this.#touchStartX;
    if (swiped > 50) this.unfold();
    if (swiped < -50) this.fold();
  };
}
