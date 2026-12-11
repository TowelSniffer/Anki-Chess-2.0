import { slide, type SlideParams } from 'svelte/transition';

// Log a previous value for a $state
export function trackPrevious(getter: () => any) {
  let previous = $state();
  let current = $state(getter());

  $effect(() => {
    const next = getter();
    if (next !== current) {
      previous = current;
      current = next;
    }
  });

  return {
    get value() {
      return previous;
    },
  };
}

// Transition Guard for UI teardowns
export function safeSlide(node: Element, params?: SlideParams) {
  // GUARD: If Anki ripped the node out of the document, skip the out-animation
  if (!node.isConnected) {
    return { duration: 0 };
  }
  return slide(node, params);
}
