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
type AppFunctions = Required<
  Pick<
    Window,
    | 'updateChessMode'
    | 'updateRawPgn'
    | 'updateUserText'
    | 'updateChapterIdx'
    | 'updateCardKey'
    | 'refreshUserConfig'
  >
>;

/** Called by the app once it is mounted. Returns a function that takes them away again. */
export function exposeApp(functions: AppFunctions) {
  Object.assign(window, functions);
  return () => {
    for (const name of Object.keys(functions) as (keyof AppFunctions)[]) delete window[name];
  };
}

export const setBoardMode = (mode: BoardModes) => window.updateChessMode?.(mode);

/** Replaces everything on the board, chapters included */
export const loadPgn = (pgn: string) => window.updateRawPgn?.(pgn);

/** Opens another chapter, if it isn't the one the card is on already */
export function setChapter(index: number) {
  if (index === window.chapterIdx || !window.updateChapterIdx) return;
  window.chapterIdx = index;
  window.updateChapterIdx(index);
}

/** Note which card is on screen, for the comparisons the next one needs */
export function rememberCard(card: Card) {
  window.chapterIdx = card.chapterIdx;
  window.__CHESS_LAST_CARD_ID__ = cardTemplateId();
}

/** Shows another card, or the other side of this one, in the app that is already running */
export function showCard(card: Card) {
  // Another card template (or note type) has its own settings: read them before reloading
  if (!card.isAnswerSide && cardTemplateId() !== window.__CHESS_LAST_CARD_ID__) {
    window.refreshUserConfig?.();
  }
  window.updateChapterIdx?.(card.chapterIdx);
  window.updateRawPgn?.(card.rawPgn);
  window.updateChessMode?.(card.boardMode);
  window.updateUserText?.(card.userText);
  // Last, so the reload it triggers sees all of the above
  window.updateCardKey?.(card.cardKey);
  rememberCard(card);
}
