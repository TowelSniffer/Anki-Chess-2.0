/**
 * Single source of truth for keyboard shortcuts.
 *
 * - ShortcutManager.svelte matches key events against this list and must supply a handler for
 *   every id (the compiler enforces it), so a binding can't exist without being listed here.
 * - Tooltips and menu hints read their key text from here (see shortcutTip.ts).
 * - scripts/build-keybinds.ts writes the list into src/assets/docs/_Keybinds.md.
 *
 * Keep this file free of app imports: the docs script loads it in plain Node.
 */

export interface ShortcutDef {
  id: string;
  /** KeyboardEvent.key, lowercase for letters (matching ignores case) */
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  /** Heading the shortcut is listed under in the Keybinds help page */
  group: string;
  /** What it does, as shown in the Keybinds help page */
  description: string;
}

export const SHORTCUTS = [
  // Arrow Keys
  { id: 'nextMove', key: 'ArrowRight', group: 'Arrow Keys', description: 'Navigates forwards to the next move.' },
  { id: 'prevMove', key: 'ArrowLeft', group: 'Arrow Keys', description: 'Navigates backwards to the previous move.' },
  { id: 'resetBoard', key: 'ArrowDown', group: 'Arrow Keys', description: 'Resets the board to the starting position.' },

  // Board
  { id: 'flipBoard', key: 'f', ctrl: true, group: 'Board', description: 'Flip the board.' },

  // Engine
  { id: 'engineToggle', key: ' ', ctrl: true, shift: true, group: 'Engine', description: 'Turn the engine on or off.' },
  { id: 'enginePause', key: ' ', ctrl: true, group: 'Engine', description: 'Pause or resume analysis.' },
  { id: 'analyseLine', key: 'a', ctrl: true, group: 'Engine', description: 'Analyse PGN: evaluate and grade each move from here to the end of the line (engine must be on).' },

  // PGN editing
  { id: 'editCard', key: 'e', ctrl: true, shift: true, group: 'PGN editing', description: 'Open the current card in the PGN editor to change it (companion addon).' },
  { id: 'previousChapter', key: 'Tab', ctrl: true, group: 'PGN editing', description: 'Switch back to the chapter that was open before this one.' },
  { id: 'deleteChapter', key: 'w', ctrl: true, group: 'PGN editing', description: 'Delete the current chapter (PGN editor only).' },

  // Menus
  { id: 'openConfig', key: 'c', ctrl: true, group: 'Menus', description: 'Card config menu.' },
  { id: 'openHelp', key: 'h', ctrl: true, group: 'Menus', description: 'Help window.' },
  { id: 'closeMenus', key: 'Escape', group: 'Menus', description: 'Close any open menu or window.' },
] as const satisfies readonly ShortcutDef[];

export type ShortcutId = (typeof SHORTCUTS)[number]['id'];

const KEY_NAMES: Record<string, string> = {
  ' ': 'Space',
  ArrowLeft: 'Arrow Left',
  ArrowRight: 'Arrow Right',
  ArrowUp: 'Arrow Up',
  ArrowDown: 'Arrow Down',
  Escape: 'Esc',
};

/** "Ctrl + Shift + Space" */
export function formatShortcut(def: ShortcutDef): string {
  const key = KEY_NAMES[def.key] ?? (def.key.length === 1 ? def.key.toUpperCase() : def.key);
  return [def.ctrl && 'Ctrl', def.shift && 'Shift', key].filter(Boolean).join(' + ');
}

/** Key text for a shortcut id, e.g. shortcutKeys('engineToggle') -> "Ctrl + Shift + Space" */
export function shortcutKeys(id: ShortcutId): string {
  const def = SHORTCUTS.find((s) => s.id === id);
  return def ? formatShortcut(def) : '';
}

/** "Turn Engine On (Ctrl + Shift + Space)" */
export function withShortcut(label: string, id: ShortcutId): string {
  const keys = shortcutKeys(id);
  return keys ? `${label} (${keys})` : label;
}

/** The shortcut a key event triggers, if any. Modifiers must match exactly. */
export function matchShortcut(event: {
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
}): (typeof SHORTCUTS)[number] | undefined {
  const key = event.key.toLowerCase();
  return SHORTCUTS.find(
    (s: ShortcutDef) =>
      s.key.toLowerCase() === key && !!s.ctrl === event.ctrlKey && !!s.shift === event.shiftKey,
  );
}

/** Markdown list of every shortcut, grouped under "### group" headings in list order */
export function shortcutsMarkdown(): string {
  const groups = new Map<string, ShortcutDef[]>();
  for (const s of SHORTCUTS as readonly ShortcutDef[]) {
    groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  }
  return [...groups]
    .map(
      ([group, defs]) =>
        `### ${group}\n` +
        defs.map((s) => `* \`${formatShortcut(s)}\`: ${s.description}`).join('\n'),
    )
    .join('\n\n');
}
