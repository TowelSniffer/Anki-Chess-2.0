import { slide, type SlideParams } from 'svelte/transition';

// Transition Guard for UI teardowns
export function safeSlide(node: Element, params?: SlideParams) {
  // GUARD: If Anki ripped the node out of the document, skip the out-animation
  if (!node.isConnected) {
    return { duration: 0 };
  }
  return slide(node, params);
}
