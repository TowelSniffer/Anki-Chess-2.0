/**
 * What Anki and the add-on left on the page for us to read.
 *
 * These are functions, not constants: the page outlives the card, so the answer can change.
 */

/** Set on the template's anchor by the add-on's own windows; absent on a card */
export type WindowMode = 'addon-settings' | 'addon-general-settings' | 'addon-about' | 'pgn-editor';

export const cardAnchor = () => document.getElementById('chessRs-root');

export const windowMode = () => cardAnchor()?.getAttribute('data-mode') as WindowMode | null | undefined;

// --- The card's template ---

export const cardTemplate = () => window.CARD_CONFIG;

/** The settings saved in the card's template */
export const savedCardConfig = () => window.USER_CONFIG;

/** Tells card templates apart: each has its own settings */
export const cardTemplateId = () =>
  `${window.CARD_CONFIG?.modelName ?? ''}_${window.CARD_CONFIG?.cardName ?? ''}`;

/** The card on screen is one of a cloze note's */
export const isClozeCard = () => !!window.cId;

// --- The add-on's settings ---

export const addonConfig = (): Record<string, any> => window.__ADDON_CONFIG_STATE__ ?? {};

/** Settings of every chess card type. Undefined in review, where the add-on doesn't send them. */
export const allCardConfigs = () => window.__CHESS_MODEL_CONFIGS__;

/** Names of every chess note type (general settings window) */
export const chessNoteTypeNames = () => window.__ALL_MODELS__ ?? [];

// --- The PGN editor ---

/** True in the add-on's PGN editor window */
export const isEditorPage = () => window.__EDITOR_PGN__ !== undefined;

export const editorPgn = () => window.__EDITOR_PGN__;

export const editorChapter = () => window.__EDITOR_CHAPTER__ ?? 0;

export const editorDialogId = () => window.__EDITOR_DIALOG_ID__;

/** The note being edited, when the editor wasn't opened to make a new one */
export const editedNote = () => window.__EDITOR_NOTE__;

/** Where the editor can save a card, and where it last did */
export function saveTargets() {
  const chessNoteTypes = window.__ANKI_NOTE_TYPES__ ?? [];
  const decks = window.__ANKI_DECKS__ ?? [];
  const noteTypes = (window.__ANKI_MODELS_INFO__ ?? []).filter(
    (m) => chessNoteTypes.includes(m.name) || m.hasPgn,
  );
  return {
    decks,
    noteTypes,
    // The first when it was never used, or is gone
    lastDeckIndex: Math.max(0, decks.indexOf(window.__LAST_DECK__ ?? '')),
    lastNoteTypeIndex: Math.max(
      0,
      noteTypes.findIndex((m) => m.name === window.__LAST_NOTE__),
    ),
  };
}

/** What the import window was last set to */
export const lastImport = (): Record<string, any> => window.__LAST_IMPORT__ ?? {};
