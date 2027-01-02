import type { GameStore } from '$stores/gameStore.svelte';
import { openingUrl } from '$features/chessJs/openings';
import { userConfig } from '$stores/userConfig.svelte';
import { setTrackedTimeout } from '$utils/toolkit/whiteElephantDraw';
import { editReviewedNote, isAnkiDesktop, openEditorExplorer, openExplorerWindow } from './addon';
import { editorDialogId } from './pageData';
import { setBoardMode } from './runningApp';

/** Things the user can do that involve Anki, with what happens instead where it isn't there */

/** Flips the card to its back once the puzzle is over, if the user wants that */
export function showViewer(): void {
  if (!userConfig.opts.autoAdvance) return;
  setTrackedTimeout(() => {
    if (isAnkiDesktop()) {
      pycmd('ans');
    } else if (typeof AnkiDroidJS !== 'undefined') {
      showAnswer();
    } else {
      setBoardMode('Viewer');
    }
  }, 300);
}

/**
 * Opens Lichess's opening explorer on an opening, or on its front page without one. In Anki it
 * gets a window of its own; one opened from the PGN editor closes with it.
 */
export function openExplorer(opening?: string) {
  const url = openingUrl(opening);
  const dialogId = editorDialogId();
  if (dialogId && isAnkiDesktop()) {
    openEditorExplorer(url, dialogId);
  } else if (isAnkiDesktop() && userConfig.hasAddon) {
    openExplorerWindow(url);
  } else {
    window.open(url, '_blank');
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
  if (!isAnkiDesktop()) return;
  const pgnData = gameStore.isMirrored ? '' : (gameStore.exportFullPgn() ?? '');
  editReviewedNote(pgnData, gameStore.activeGameIndex);
}
