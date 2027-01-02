import type { BoardModes } from '$Types/ChessStructs';
import { mount, unmount } from 'svelte';
import App from './App.svelte';
import TemplateConfig from '$components/TemplateConfig.svelte';
import GeneralSettings from '$components/GeneralSettings.svelte';
import HelpWrapper from '$components/HelpWrapper.svelte';
import '$scss/app.scss';
import { devPgn, devBoardMode, devText } from '$utils/configs/defaults';
import { getPgnTagValue } from '$features/pgn/pgnParsing';
import { isAddonBridgeCompatible } from '$utils/toolkit/addonBridge';

const mountApp = () => {
  // Locate Anki's card markers for data harvesting
  const ankiMarker = document.getElementById('chessRs-root');

  // GUARD: If the current card layout does not have your anchor div,
  // the user has switched note types. Purge the app from the screen immediately.
  if (!ankiMarker) {
    completeSelfDestruct();
    return;
  }

  // Add-on windows (settings, PGN editor) can't work if this template was installed by a newer
  // add-on than the one running here (e.g. synced from another computer)
  const dataMode = ankiMarker.getAttribute('data-mode');
  if (dataMode && !isAddonBridgeCompatible()) {
    ankiMarker.textContent =
      'This AnkiChess template is newer than the AnkiChess add-on on this computer. ' +
      'Update the add-on from Tools > Add-ons > Check for Updates, then restart Anki.';
    ankiMarker.style.padding = '2rem';
    return;
  }

  // Check if we are in the Python Addon Settings Webview
  if (dataMode === 'addon-settings') {
    mount(TemplateConfig, { target: ankiMarker });
    return;
  }

  if (ankiMarker.getAttribute('data-mode') === 'addon-general-settings') {
    mount(GeneralSettings, { target: ankiMarker });
    return;
  }

  if (ankiMarker.getAttribute('data-mode') === 'addon-about') {
    mount(HelpWrapper, {
      target: ankiMarker,
      props: { isHelpOpen: true, isStandalone: true },
    });
    return;
  }

  if (ankiMarker.getAttribute('data-mode') === 'pgn-editor') {
    const editorPgn = (window as any).__EDITOR_PGN__ ?? `*`;

    mount(App, {
      target: ankiMarker,
      props: {
        rawPgn: editorPgn,
        boardMode: 'Viewer',
        userText: '',
        chapterIdx: window.__EDITOR_CHAPTER__ ?? 0,
        isEditor: true,
      },
    });
    return;
  }

  const textDiv = document.getElementById('anki-textField');
  const pgnDiv = document.getElementById('anki-pgn');
  const pgnContent = pgnDiv ? pgnDiv.textContent?.trim() : devPgn;
  const isAnswerSide = !!document.getElementById('chessRs-isAnswer');

  const cIdEl = document.querySelector('.cloze');
  const chapterIdx = resolveChapterIdx(pgnContent || '');

  (window as any).chapterIdx = chapterIdx;
  (window as any).cId = cIdEl?.getAttribute('data-ordinal') || null;

  const boardMode: BoardModes = import.meta.env.DEV
    ? devBoardMode
    : isAnswerSide
      ? 'Viewer'
      : (ankiMarker.getAttribute('data-boardMode') as BoardModes);
  const userTextFromAnki = import.meta.env.DEV ? devText : (textDiv?.innerHTML ?? '');

  // Every question shown is a new card to play, even when nothing above differs from the last
  // one: sibling cards of a note (Card 1, Card 2...) share the PGN and the chapter. The answer
  // side re-runs this script for the same card, so it keeps the key.
  if (!isAnswerSide) (window as any).__CHESS_CARD_KEY__ = ((window as any).__CHESS_CARD_KEY__ ?? 0) + 1;
  const cardKey: number = (window as any).__CHESS_CARD_KEY__ ?? 1;

  // Fetch or construct the permanent, body-anchored persistent wrapper
  let persistentRoot = document.getElementById('chessRs-persistent-root');

  // Anki can wipe the page under a running app. It would carry on unseen, engine included.
  if (!isAppOnPage()) {
    destroyApp();
    persistentRoot = null;
  }

  if (!persistentRoot) {
    persistentRoot = document.createElement('div');
    persistentRoot.id = 'chessRs-persistent-root';
    document.body.appendChild(persistentRoot);

    // Mount exactly once on global window structure
    const app = mount(App, {
      target: persistentRoot,
      props: {
        rawPgn: pgnContent,
        boardMode: boardMode,
        userText: userTextFromAnki,
        chapterIdx: chapterIdx,
        cardKey,
      },
    });
    (window as any).__ANKI_CHESS_APP__ = app;
    // Anki re-runs this script for every card, and only the copy of Svelte that mounted the app
    // can unmount it: another copy's unmount() does nothing, so onDestroy would never run
    (window as any).__ANKI_CHESS_UNMOUNT__ = () => unmount(app);
  } else {
    // SMOOTH TRANSITION: Application already exists; push changes down reactive lanes

    // Another card template (or note type) has its own settings: read them before reloading.
    // This goes through the running app: Anki re-runs this script for every card, so the
    // stores imported here are fresh copies, not the ones the app is using.
    const cardId = `${window.CARD_CONFIG?.modelName ?? ''}_${window.CARD_CONFIG?.cardName ?? ''}`;
    if (!isAnswerSide && cardId !== (window as any).__CHESS_LAST_CARD_ID__) {
      (window as any).refreshUserConfig?.();
    }
    if ((window as any).updateChapterIdx) {
      (window as any).chapterIdx = chapterIdx;
      (window as any).updateChapterIdx(chapterIdx);
    }
    if (window.updateRawPgn) {
      window.updateRawPgn(pgnContent);
    }
    if (window.updateChessMode) window.updateChessMode(boardMode);
    if ((window as any).updateUserText) (window as any).updateUserText(userTextFromAnki);
    // Last, so the reload it triggers sees all of the above
    if ((window as any).updateCardKey) (window as any).updateCardKey(cardKey);
  }
  (window as any).__CHESS_LAST_CARD_ID__ =
    `${window.CARD_CONFIG?.modelName ?? ''}_${window.CARD_CONFIG?.cardName ?? ''}`;

  // Safety net: Anki desktop sets the new body class (card1, card2...) in its onUpdateHook,
  // i.e. after this script has run. Re-resolve once it has, in case the DOM ordinal was missing.
  // Anki replaces the onUpdateHook array for every card, so this is pushed on every mount.
  const updateHook = (window as any).onUpdateHook;
  if (Array.isArray(updateHook)) {
    updateHook.push(() => {
      const idx = resolveChapterIdx(pgnContent || '');
      if (idx !== (window as any).chapterIdx && (window as any).updateChapterIdx) {
        (window as any).chapterIdx = idx;
        (window as any).updateChapterIdx(idx);
      }
    });
  }
};

/**
 * Works out which chapter the current card should open on.
 * 1. [StartChapter "n"] (Basic notes)
 * 2. [ClozeMap "ord:idx,..."] (Cloze notes), using the active cloze's ordinal
 * 3. The active cloze's content (legacy cards without tags)
 */
function resolveChapterIdx(pgnContent: string): number {
  const cIdEl = document.querySelector('.cloze');
  const clData = cIdEl?.getAttribute('data-cloze') || (cIdEl as HTMLElement | null)?.innerText;

  const startChapterTag = getPgnTagValue(pgnContent, 'StartChapter');
  if (startChapterTag) {
    const parsed = parseInt(String(startChapterTag).trim(), 10);
    return isNaN(parsed) ? 0 : parsed;
  }

  const clozeMapTag = getPgnTagValue(pgnContent, 'ClozeMap');
  if (clozeMapTag) {
    // Prefer the active cloze's data-ordinal: it's part of the new card's HTML, whereas Anki
    // desktop only updates body.className (card1, card2...) after card scripts have run, so on a
    // sibling card from the same note the class still belongs to the previous card.
    const domOrd = cIdEl?.getAttribute('data-ordinal');
    const classOrd = document.body.className.match(/card(\d+)/)?.[1];
    const cardOrd = domOrd || classOrd || '1';

    for (const pair of String(clozeMapTag).split(',')) {
      const [cOrd, idxStr] = pair.split(':');
      if (cOrd.trim() === cardOrd) {
        const parsed = parseInt(idxStr, 10);
        return isNaN(parsed) ? 0 : parsed;
      }
    }
    return 0;
  }

  if (clData && clData !== '[...]') {
    const parsed = parseInt(clData.trim(), 10);
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}

window.mountChess = mountApp;

if (!(window as any).CARD_CONFIG) mountApp();

if (typeof (window as any).onUpdateHook !== 'undefined') {
  // Guard: Ensure we only register our lifecycle watcher once across card transitions
  if (!(window as any).__ANKI_CHESS_HOOK_REGISTERED__) {
    (window as any).onUpdateHook.push(() => {
      const markerExists = !!document.getElementById('chessRs-root');
      const hasActiveApp = !!document.getElementById('chessRs-persistent-root');

      // If our persistent root is active on screen but the target card layout
      // doesn't contain a chess anchor, the user has swiped to a standard note.
      if (hasActiveApp && !markerExists) {
        completeSelfDestruct();
      }
    });
    (window as any).__ANKI_CHESS_HOOK_REGISTERED__ = true;
  }
}

/** False when there is no app, and when Anki has removed or emptied its root element */
function isAppOnPage() {
  return !!document.getElementById('chessRs-persistent-root')?.firstChild;
}

/** Stops the running app and removes it, whether or not its elements are still on the page */
function destroyApp() {
  if (typeof (window as any).__ANKI_CHESS_TEARDOWN__ === 'function') {
    (window as any).__ANKI_CHESS_TEARDOWN__();
    delete (window as any).__ANKI_CHESS_TEARDOWN__;
  }

  if ((window as any).__ANKI_CHESS_APP__) {
    try {
      (window as any).__ANKI_CHESS_UNMOUNT__?.();
    } catch (e) {
      console.warn('Clean unmount failed', e);
    }
    delete (window as any).__ANKI_CHESS_APP__;
    delete (window as any).__ANKI_CHESS_UNMOUNT__;
  }

  const persistentRoot = document.getElementById('chessRs-persistent-root');
  if (persistentRoot) {
    persistentRoot.remove();
  }
}

function completeSelfDestruct() {
  destroyApp();

  // Stop observing once the app has cleanly self-destructed
  if ((window as any).__ANKI_CHESS_OBSERVER__) {
    (window as any).__ANKI_CHESS_OBSERVER__.disconnect();
    delete (window as any).__ANKI_CHESS_OBSERVER__;
  }
}

// Global Mutation Observer Strategy
// Initialize the observer if it isn't already tracking state changes
if (!(window as any).__ANKI_CHESS_OBSERVER__) {
  const observer = new MutationObserver(() => {
    const markerExists = !!document.getElementById('chessRs-root');
    const hasActiveApp = !!document.getElementById('chessRs-persistent-root');

    // If the app frame exists on body, but the card DOM has been wiped of our marker,
    // a foreign note type has loaded. Trigger clean up pipelines instantly.
    if (hasActiveApp && !markerExists) {
      completeSelfDestruct();
    } else if ((window as any).__ANKI_CHESS_APP__ && !isAppOnPage()) {
      // The app itself was wiped: stop it now, the next card mounts a new one
      destroyApp();
    }
  });

  // Track standard structural child mutations within the persistent document body frame
  observer.observe(document.body, { childList: true, subtree: true });
  (window as any).__ANKI_CHESS_OBSERVER__ = observer;
}
