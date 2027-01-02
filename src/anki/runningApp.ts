import type { BoardModes } from '$Types/ChessStructs';
import type { Card } from './card';
import { cardTemplateId } from './pageData';

/**
 * The way in to the app that is already on the page.
 *
 * Anki runs the bundle again for every side of every card, and each run is a fresh copy: its
 * stores aren't the ones the app on screen uses. So the app leaves these functions on window,
 * and later copies pass the new card on through them.
 */
export interface RunningApp {
  showCard(card: Card): void;
  /** Replaces everything on the board, chapters included */
  loadPgn(pgn: string): void;
  setChapter(index: number): void;
  setBoardMode(mode: BoardModes): void;
  /** Re-reads the card's settings from the page */
  refreshUserConfig(): void;
}

/** Called by the app once it is mounted. Returns a function that takes them away again. */
export function exposeApp(app: RunningApp) {
  window.__ANKI_CHESS_APP__ = app;
  return () => {
    delete window.__ANKI_CHESS_APP__;
  };
}

/** False too when the app on the page is from a template before __ANKI_CHESS_APP__ */
export const canReachApp = () => !!window.__ANKI_CHESS_APP__;

export const setBoardMode = (mode: BoardModes) => window.__ANKI_CHESS_APP__?.setBoardMode(mode);
export const loadPgn = (pgn: string) => window.__ANKI_CHESS_APP__?.loadPgn(pgn);
/** Opens another chapter, if it isn't the one the card is on already */
export const setChapter = (index: number) => window.__ANKI_CHESS_APP__?.setChapter(index);

/** Remembers which card template's settings the app has read */
export function rememberTemplate() {
  window.__CHESS_LAST_CARD_ID__ = cardTemplateId();
}

/** Shows another card, or the other side of this one, in the app that is already running */
export function showCard(card: Card) {
  // Another card template (or note type) has its own settings: read them before the card opens
  if (!card.isAnswerSide && cardTemplateId() !== window.__CHESS_LAST_CARD_ID__) {
    window.__ANKI_CHESS_APP__?.refreshUserConfig();
  }
  window.__ANKI_CHESS_APP__?.showCard(card);
  rememberTemplate();
}
