import type { Page } from '@playwright/test';
import { REQUIRED_BRIDGE_VERSION } from '../../src/anki/addon';
import { openCard, type CardOptions } from './card';

export interface Note {
  isCloze?: boolean;
  /** Opened on a note that exists, rather than to make a new one */
  isSaved?: boolean;
}

/** The add-on's PGN editor, in the dev server */
export async function openEditor(
  page: Page,
  pgn: string,
  { isCloze = false, isSaved = true }: Note = {},
  options: CardOptions = {},
) {
  await page.route('**/?review', async (route) => {
    const body = await (await route.fetch()).text();
    await route.fulfill({
      contentType: 'text/html',
      body: body.replace('id="chessRs-root"', 'id="chessRs-root" data-mode="pgn-editor"'),
    });
  });
  await page.addInitScript(
    ([pgn, isCloze, isSaved, bridge]) => {
      const w = window as any;
      w.ANKI_CHESS_BRIDGE_VERSION = bridge;
      w.__EDITOR_PGN__ = pgn;
      w.__ANKI_DECKS__ = ['Deck'];
      w.__ANKI_NOTE_TYPES__ = ['Chess'];
      w.__ANKI_MODELS_INFO__ = [{ name: 'Chess', isCloze, hasPgn: true }];
      if (isSaved)
        w.__EDITOR_NOTE__ = {
          id: 1,
          mod: 1,
          isCloze,
          deck: 'Deck',
          noteType: 'Chess',
          clozeField: '',
        };
      w.sent = [];
      w.pycmd = (message: string) => w.sent.push(message);
    },
    [pgn, isCloze, isSaved, REQUIRED_BRIDGE_VERSION] as const,
  );
  page.on('dialog', (dialog) => dialog.accept());
  await openCard(page, options);
}

/** Runs something on the game store: `g` */
export const run = (page: Page, code: string) =>
  page.evaluate((code) => new Function('g', code)((window as any).gameStore), code);
