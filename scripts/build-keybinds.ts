/**
 * Writes the shortcut list from src/features/shortcuts/shortcuts.ts into _Keybinds.md, between
 * the SHORTCUTS markers. Text outside the markers is hand-written and left alone.
 * Runs before dev/build; pass --check to fail instead of writing when the doc is stale.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shortcutsMarkdown } from '../src/features/shortcuts/shortcuts';

const START = '<!-- SHORTCUTS:START (generated from src/features/shortcuts/shortcuts.ts, do not edit) -->';
const END = '<!-- SHORTCUTS:END -->';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docPath = path.join(root, 'src/assets/docs/_Keybinds.md');

const current = fs.readFileSync(docPath, 'utf8');
const startIdx = current.indexOf('<!-- SHORTCUTS:START');
const endIdx = current.indexOf(END);
if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
  console.error(`build-keybinds: SHORTCUTS markers not found in ${docPath}`);
  process.exit(1);
}

const next =
  current.slice(0, startIdx) + `${START}\n${shortcutsMarkdown()}\n` + current.slice(endIdx);

if (next === current) {
  console.log('build-keybinds: _Keybinds.md is up to date');
} else if (process.argv.includes('--check')) {
  console.error('build-keybinds: _Keybinds.md is out of date, run `npm run build:keybinds`');
  process.exit(1);
} else {
  fs.writeFileSync(docPath, next);
  console.log('build-keybinds: updated _Keybinds.md');
}
