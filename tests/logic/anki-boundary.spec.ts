import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const root = join(import.meta.dirname, '../..');

// The stand-in for a card's settings on the dev server has to be put where Anki puts them
const EXCEPTIONS = ['src/utils/configs/defaults.ts'];

test('only src/anki talks to Anki and the add-on', () => {
  const globals = readFileSync(join(root, 'src/anki/globals.d.ts'), 'utf8');
  const shared = [...globals.split('interface Window')[1].matchAll(/^ {4}(\w+)\?:/gm)].map((m) => m[1]);
  expect(shared).toContain('USER_CONFIG');
  expect(shared).toContain('__CHESS_WORKER__');

  const direct = new RegExp(
    String.raw`\b(pycmd|AnkiDroidJS|showAnswer)\b|\bwindow( as any\))?\??\.(${shared.join('|')})\b`,
  );
  const found = readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && /\.(ts|svelte)$/.test(f.name))
    .map((f) => relative(root, join(f.parentPath, f.name)).replaceAll('\\', '/'))
    .filter((path) => !path.startsWith('src/anki/') && !EXCEPTIONS.includes(path))
    .flatMap((path) =>
      readFileSync(join(root, path), 'utf8')
        .split('\n')
        .flatMap((line, i) => (direct.test(line) ? [`${path}:${i + 1} ${line.trim()}`] : [])),
    );
  expect(found, 'use the functions in src/anki instead').toEqual([]);
});
