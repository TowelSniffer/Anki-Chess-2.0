import { mount, unmount } from 'svelte';
import App from '../App.svelte';
import TemplateConfig from '$components/TemplateConfig.svelte';
import GeneralSettings from '$components/GeneralSettings.svelte';
import HelpWrapper from '$components/HelpWrapper.svelte';
import { isAddonBridgeCompatible } from './addon';
import { readCard, resolveChapterIdx, type Card } from './card';
import {
  cardAnchor,
  cardTemplate,
  editorChapter,
  editorPgn,
  windowMode,
  type WindowMode,
} from './pageData';
import { canReachApp, rememberTemplate, setChapter, showCard } from './runningApp';

/**
 * When the app starts and stops.
 *
 * Anki's reviewer is one page for the whole session. For each side of each card it replaces
 * the contents of #qa and runs the template's scripts again, this bundle included. To keep the
 * board from being rebuilt (and flickering) on every flip, the app lives outside #qa, in an
 * element of its own on the body, and later cards are passed on to it (runningApp.ts).
 *
 * The price is that Anki doesn't clean it up, and nothing tells us when it should go. So:
 * - watchPage() removes it once the card on the page isn't a chess card any more, or once
 *   Anki has wiped the app's own element;
 * - destroyApp() is the only way it is removed. Everything that has to stop then (engine,
 *   timers, listeners) belongs in the onDestroy of the component that started it.
 */

const APP_ROOT_ID = 'chessRs-persistent-root';

/** Elements that menus, dialogs and tooltips put directly on the body */
const BODY_ELEMENTS = '.menu, .modal-backdrop, .nagTooltip, .global, .global-tooltip';

/** Runs every time Anki loads the bundle */
export function start() {
  window.mountChess = mountCard;
  // The card template calls mountChess itself, once its settings are on the page too
  if (!cardTemplate()) mountCard();
  watchPage();
}

function mountCard() {
  const anchor = cardAnchor();
  if (!anchor) {
    // Not a chess card: the user has moved on to another note type
    stop();
    return;
  }

  const mode = windowMode();
  if (mode) {
    mountAddonWindow(mode, anchor);
    return;
  }

  const card = readCard();

  if (isAppOnPage() && canReachApp()) {
    showCard(card);
  } else {
    // Anki can wipe the page under a running app. It would carry on unseen, engine included.
    // Or the template was updated while an app from before was open.
    destroyApp();
    mountApp(card);
  }

  recheckChapterAfterUpdate(card.rawPgn);
}

/** The add-on's own windows: each is a page for just the one thing, so nothing to clean up */
function mountAddonWindow(mode: WindowMode, target: HTMLElement) {
  // They can't work if this template was installed by a newer add-on than the one running here
  // (e.g. synced from another computer)
  if (!isAddonBridgeCompatible()) {
    target.textContent =
      'This AnkiChess template is newer than the AnkiChess add-on on this computer. ' +
      'Update the add-on from Tools > Add-ons > Check for Updates, then restart Anki.';
    target.style.padding = '2rem';
    return;
  }

  switch (mode) {
    case 'addon-settings':
      mount(TemplateConfig, { target });
      break;
    case 'addon-general-settings':
      mount(GeneralSettings, { target });
      break;
    case 'addon-about':
      mount(HelpWrapper, { target, props: { isHelpOpen: true, isStandalone: true } });
      break;
    case 'pgn-editor':
      mount(App, {
        target,
        props: {
          card: {
            rawPgn: editorPgn() ?? '*',
            boardMode: 'Viewer',
            userText: '',
            chapterIdx: editorChapter(),
            isAnswerSide: false,
          },
          isEditor: true,
        },
      });
      break;
  }
}

function mountApp(card: Card) {
  const target = document.createElement('div');
  target.id = APP_ROOT_ID;
  document.body.appendChild(target);

  const app = mount(App, { target, props: { card } });
  // Only the copy of Svelte that mounted the app can unmount it: in the copy a later card
  // loads, unmount() does nothing. So this copy's goes on window.
  window.__ANKI_CHESS_UNMOUNT__ = () => unmount(app);
  rememberTemplate();
}

/**
 * Safety net: Anki desktop sets the new body class (card1, card2...) in its onUpdateHook, i.e.
 * after this script has run. Looks for the chapter again once it has, in case the DOM ordinal
 * was missing. Anki replaces the onUpdateHook array for every card, so this is done on each.
 */
function recheckChapterAfterUpdate(rawPgn: string) {
  if (!Array.isArray(window.onUpdateHook)) return;
  window.onUpdateHook.push(() => setChapter(resolveChapterIdx(rawPgn)));
}

/** False when there is no app, and when Anki has removed or emptied its root element */
function isAppOnPage() {
  return !!document.getElementById(APP_ROOT_ID)?.firstChild;
}

/** Stops the running app and removes it, whether or not its elements are still on the page */
function destroyApp() {
  const unmountApp = window.__ANKI_CHESS_UNMOUNT__;
  if (unmountApp) {
    delete window.__ANKI_CHESS_UNMOUNT__;
    try {
      unmountApp();
    } catch (e) {
      console.warn('Clean unmount failed', e);
    }
    document.querySelectorAll(BODY_ELEMENTS).forEach((el) => el.remove());
  }
  document.getElementById(APP_ROOT_ID)?.remove();
}

/** Removes the app and stops watching for it. The next chess card starts both again. */
function stop() {
  destroyApp();
  window.__ANKI_CHESS_OBSERVER__?.disconnect();
  delete window.__ANKI_CHESS_OBSERVER__;
}

/** Removes the app when it no longer belongs on the page. Nothing else tells us when that is. */
function watchPage() {
  if (window.__ANKI_CHESS_OBSERVER__) return; // an earlier card's copy is already watching

  const observer = new MutationObserver(() => {
    if (document.getElementById(APP_ROOT_ID) && !cardAnchor()) {
      // The app is there but the card isn't a chess card any more
      stop();
    } else if (window.__ANKI_CHESS_UNMOUNT__ && !isAppOnPage()) {
      // The app itself was wiped: stop it now, the next card mounts a new one
      destroyApp();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.__ANKI_CHESS_OBSERVER__ = observer;
}
