import { editorDialogId } from './pageData';

/**
 * Messages to and from the companion add-on: one function per chessRs:* message, matching the
 * handlers in the add-on's ipc.py. Messages do nothing where there is no Anki desktop to
 * receive them (the dev server, AnkiDroid, AnkiMobile).
 */

/**
 * Compatibility between this template and the companion add-on.
 *
 * The add-on ships its own copy of the template and installs it, so normally the two match.
 * They can differ for a while across computers: a template installed by a newer add-on on one
 * computer syncs to another that still has an older add-on. The add-on reports which version
 * of the message protocol (the chessRs:* messages) it speaks; when it is too old, add-on
 * features are switched off instead of sending messages it doesn't understand.
 *
 * Bump this together with BRIDGE_VERSION in the add-on's config.py whenever a change needs
 * the add-on and template to be updated together.
 */
export const REQUIRED_BRIDGE_VERSION = 2;

/** The protocol version the add-on in this window speaks (1 for add-ons that don't say) */
export function addonBridgeVersion(): number {
  return Number(window.ANKI_CHESS_BRIDGE_VERSION) || 1;
}

export function isAddonBridgeCompatible(): boolean {
  return addonBridgeVersion() >= REQUIRED_BRIDGE_VERSION;
}

/** True once the add-on has answered our handshake */
export const isAddonInstalled = () => window.ANKI_CHESS_ADDON_INSTALLED === true;

/** True on Anki desktop, with or without the add-on */
export const isAnkiDesktop = () => typeof pycmd !== 'undefined';

// --- Sending ---

type OnAnswer = (answer: unknown) => void;

/** Objects are sent as JSON, text as it is */
function send(message: string, payload: unknown, onAnswer?: OnAnswer) {
  if (!isAnkiDesktop()) return;
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const command = `chessRs:${message}:${text}`;
  if (onAnswer) pycmd(command, onAnswer);
  else pycmd(command);
}

/** Waits for Anki to make pycmd available on a page that has only just opened */
export async function waitForAnkiDesktop(): Promise<boolean> {
  for (let retries = 0; !isAnkiDesktop() && retries < 40; retries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return isAnkiDesktop();
}

/** Asks whether the add-on is there; it answers by setting values on the page (pageData.ts) */
export const handshake = (engineIndex: number) => send('handshake', String(engineIndex));

/** To the native engine: a UCI command, or START:<engine index> and STOP for its process */
export const sendEngineCommand = (command: string) => send('uci', command);

// --- Settings ---

/** Saves every card type's settings at once (note settings window) */
export const saveAllCardConfigs = (models: unknown) => send('saveAll', models);

export const saveAddonSettings = (config: unknown) => send('saveAddonSettings', config);

/** Remembers the PGN editor's engine options */
export const saveEditorConfig = (options: unknown) => send('saveEditorConfig', options);

/** Remembers the engine choices made in review */
export const saveEnginePrefs = (prefs: unknown) => send('saveEnginePrefs', prefs);

/** Shows a file or folder picker. The choice goes to the onPathChosen listener. */
export const browsePath = (type: 'file' | 'folder', target: string) =>
  send('browsePath', { type, target });

// --- Note types ---

interface TemplateFiles {
  frontHtml: string;
  backHtml: string;
}

/** onCreated runs once the note type exists; the add-on shows its own error otherwise */
export const createNoteType = (
  noteType: TemplateFiles & { modelName: string; isCloze: boolean; css: string },
  onCreated: () => void,
) => send('createNoteType', noteType, (created) => created === true && onCreated());

export const deleteNoteType = (modelName: string) => send('deleteModel', { modelName });

export const addCardType = (card: TemplateFiles & { modelName: string; cardName: string }) =>
  send('addCard', card);

export const deleteCardType = (modelName: string, cardName: string) =>
  send('deleteCard', { modelName, cardName });

// --- Notes ---

interface NoteContent {
  pgnData: string;
  clozeField: string;
}

/**
 * onCreated runs once the note exists. On a failure (or an older add-on, which answers
 * nothing) it doesn't.
 */
export const createNote = (
  note: NoteContent & { deckName: string; noteTypeName?: string },
  onCreated: () => void,
) => send('createNewCard', note, (created) => created === true && onCreated());

/** Answers how many were made, or undefined from an add-on that can't make several at once */
export const createNotes = (
  batch: { deckName: string; noteTypeName: string; notes: (NoteContent & { tags: string[] })[] },
  onAnswer: (created: number | undefined) => void,
) =>
  send('createNewCards', batch, (created) =>
    onAnswer(typeof created === 'number' ? created : undefined),
  );

/**
 * Saves the edited note, and closes the editor. onConflict runs instead if the note was changed
 * in Anki after the editor opened it; `force` overwrites those changes.
 */
export const updateNote = (
  note: NoteContent & { noteId: number; mod: number; removedOrds: number[]; force: boolean },
  onConflict: () => void,
) =>
  send('updateNote', { ...note, dialogId: editorDialogId() }, (result) => {
    if (result === 'conflict') onConflict();
  });

/** Opens the card under review in the PGN editor. Without a PGN it loads the saved note. */
export const editReviewedNote = (pgnData: string, chapterIdx: number) =>
  send('editNote', { pgnData, chapterIdx });

/** Remembers the deck and note type cards are added to */
export const saveExportTargets = (deck: string, note: string) =>
  send('saveExportTargets', { deck, note });

// --- Importing ---

/** Remembers what the import window is set to */
export const saveImportTargets = (state: unknown) => send('saveImportTargets', state);

/** Asks how many cards already have each of these ids */
export function countExistingCards(
  ids: string[],
  onCounts: (counts: Record<string, number>) => void,
) {
  if (!isAnkiDesktop()) return;
  window.receiveCardCounts = onCounts;
  send('checkExistingCards', ids);
}

/**
 * Asks which games or chapters already have cards. They are found by their link, which the
 * sites put in the PGN, so anything imported before this check existed counts too.
 * links: id -> the end of the link; answers with the ids that have cards
 */
export function findImported(links: Record<string, string>): Promise<string[]> {
  if (!isAnkiDesktop() || Object.keys(links).length === 0) return Promise.resolve([]);
  return new Promise((resolve) => {
    // An older add-on doesn't know the question
    const timeout = setTimeout(() => resolve([]), 5000);
    send('findImported', links, (ids) => {
      clearTimeout(timeout);
      resolve(Array.isArray(ids) ? ids : []);
    });
  });
}

// --- Opening other windows ---

/** Opens Lichess's studies in a window of the add-on's, with a button to import one */
export const browseStudies = () => send('browseStudies', editorDialogId() ?? '');

/** Opens a page in the system browser, where the user is signed in to their accounts */
export const openExternal = (url: string) => send('openExternal', url);

export const openExplorerWindow = (url: string) => send('openExplorer', url);

/** An explorer that closes together with the editor it was opened from */
export const openEditorExplorer = (url: string, dialogId: string) =>
  send('openEditorExplorer', { url, dialogId });

// --- Listening. Each returns a function that stops it. ---

type Listener = 'receiveStudy' | 'receiveBrowsePath';

function listen<K extends Listener>(name: K, listener: NonNullable<Window[K]>) {
  (window as Window)[name] = listener as Window[K];
  return () => {
    if (window[name] === listener) delete window[name];
  };
}

/** A study was picked in the browseStudies window */
export const onStudySent = (listener: (id: string) => void) => listen('receiveStudy', listener);

/** A path was picked after browsePath; for an engine, with what the engine says about itself */
export const onPathChosen = (listener: (path: string, engine?: any) => void) =>
  listen('receiveBrowsePath', listener);
