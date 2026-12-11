import { userConfig } from '$stores/userConfig.svelte';
import { shortcutKeys, withShortcut, type ShortcutId } from './shortcuts';

/** Tooltip text with its keybind appended, e.g. "Turn Engine On (Ctrl + Shift + Space)". */
export function shortcutTip(label: string, id: ShortcutId): string {
  return userConfig.opts.shortcuts ? withShortcut(label, id) : label;
}

/** Key text for menu hints; undefined while shortcuts are switched off in the config. */
export function shortcutHint(id: ShortcutId): string | undefined {
  return userConfig.opts.shortcuts ? shortcutKeys(id) : undefined;
}
