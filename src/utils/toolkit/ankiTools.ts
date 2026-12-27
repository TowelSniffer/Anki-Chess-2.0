import { openingUrl } from '$features/chessJs/openings';
import { userConfig } from '$stores/userConfig.svelte';
import { setTrackedTimeout } from './whiteElephantDraw';
import type { GameStore } from '$stores/gameStore.svelte';

export function showViewer(): void {
  if (!userConfig.opts.autoAdvance) return;
  setTrackedTimeout(() => {
    if (typeof pycmd !== 'undefined') {
      pycmd('ans');
    } else if (typeof AnkiDroidJS !== 'undefined') {
      showAnswer();
    } else {
      (window as any)?.updateChessMode('Viewer');
    }
  }, 300);
}

export function openLink(pyCmd: string, url: string) {
  // Send message to Python backend
  if (typeof pycmd !== 'undefined' && userConfig.hasAddon) {
    pycmd(`${pyCmd}:${url}`);
  } else {
    // Fallback for dev server outside Anki
    window.open(url, '_blank');
  }
}

/**
 * Opens Lichess's opening explorer on an opening, or on its front page without one. In Anki it
 * gets a window of its own; one opened from the PGN editor closes with it.
 */
export function openExplorer(opening?: string) {
  const url = openingUrl(opening);
  const dialogId = window.__EDITOR_DIALOG_ID__;
  if (dialogId && typeof pycmd !== 'undefined') {
    pycmd(`chessRs:openEditorExplorer:${JSON.stringify({ url, dialogId })}`);
  } else {
    openLink('chessRs:openExplorer', url);
  }
}

/**
 * Opens the card under review in the addon's PGN editor, which is where notes are changed
 * (review itself never writes to the note). The reviewer's working copy goes along: moves
 * tried, comments and drawn shapes, so they can be kept by saving
 * in the editor. A mirrored board is the exception: its moves are a flipped copy of the
 * note's, so the editor loads the saved note instead.
 */
export function editCardInEditor(gameStore: GameStore) {
  if (typeof pycmd === 'undefined') return;

  let pgnData = '';
  if (!gameStore.isMirrored) {
    pgnData = gameStore.exportFullPgn() ?? '';
  }
  pycmd(`chessRs:editNote:${JSON.stringify({ pgnData, chapterIdx: gameStore.activeGameIndex })}`);
}
