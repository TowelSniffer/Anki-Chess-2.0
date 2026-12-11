/**
 * Svelte action: when `active` is true, focuses a contenteditable node and selects its contents.
 * Shared by PgnViewer comments and EditorSidebar renaming.
 */
export function focusEditable(node: HTMLElement, active: boolean) {
  const applyFocus = () => {
    node.focus();
    node.click();
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  };

  // Run on initial mount if already active
  if (active) applyFocus();

  return {
    // Run whenever the 'active' parameter changes
    update(newActive: boolean) {
      if (newActive) applyFocus();
    },
  };
}
