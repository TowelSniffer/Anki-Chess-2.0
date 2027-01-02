import type { UserConfigOpts } from '$Types/UserConfig';

/**
 * Everything AnkiChess shares with Anki through the page: what Anki and the add-on put there,
 * what the add-on calls back into, and what has to outlive a card.
 *
 * Only src/anki may use these directly (tests/logic/anki-boundary.spec.ts checks it).
 * The rest of the app goes through the modules here.
 */
declare global {
  /** Sends a message to Python. Only exists on Anki desktop. */
  const pycmd: (command: string, onAnswer?: (answer: unknown) => void) => unknown;
  const AnkiDroidJS: unknown;
  /** AnkiDroid's own function to flip the card */
  const showAnswer: () => void;

  /** A note type as the add-on describes it to the editor */
  interface AnkiNoteType {
    name: string;
    isCloze?: boolean;
    hasPgn?: boolean;
  }

  /** The note an editor window was opened on */
  interface AnkiEditedNote {
    id: number;
    mod: number;
    noteType: string;
    deck: string;
    isCloze: boolean;
    clozeField: string;
  }

  interface Window {
    // --- Set by the card template (templates/front.html) ---
    USER_CONFIG?: Partial<UserConfigOpts>;
    CARD_CONFIG?: {
      modelName: string;
      cardName: string;
    };
    /** Called by the template's script once it has loaded this bundle */
    mountChess?: () => void;

    // --- Set by Anki's reviewer ---
    onUpdateHook?: (() => void)[];

    // --- Set by the add-on ---
    ANKI_CHESS_ADDON_INSTALLED?: boolean;
    ANKI_CHESS_BRIDGE_VERSION?: number;
    /** The chosen native engine exists on this computer */
    ANKI_CHESS_NATIVE_READY?: boolean;
    /** The add-on's config file */
    __ADDON_CONFIG_STATE__?: Record<string, any>;
    /** Settings of every chess card type (note settings window and PGN editor) */
    __CHESS_MODEL_CONFIGS__?: any[];
    /** Names of every chess note type (general settings window) */
    __ALL_MODELS__?: string[];

    // --- Set by the add-on, in the PGN editor only ---
    __EDITOR_PGN__?: string;
    /** Chapter the editor opens on */
    __EDITOR_CHAPTER__?: number;
    /** Identifies this editor window to the add-on */
    __EDITOR_DIALOG_ID__?: string;
    /** Set when the editor was opened on an existing note: Save updates it instead of adding */
    __EDITOR_NOTE__?: AnkiEditedNote;
    __ANKI_DECKS__?: string[];
    __ANKI_NOTE_TYPES__?: string[];
    __ANKI_MODELS_INFO__?: AnkiNoteType[];
    __LAST_DECK__?: string;
    __LAST_NOTE__?: string;
    /** The import window's saved state (see GameImporter.svelte) */
    __LAST_IMPORT__?: Record<string, any>;

    // --- Called by the add-on (see addon.ts and engineTransport.svelte.ts) ---
    receiveStudy?: (id: string) => void;
    receiveCardCounts?: (counts: Record<string, number>) => void;
    receiveBrowsePath?: (path: string, engine?: any) => void;
    receiveUciMessage?: (message: string) => void;

    // --- The running app, for the copies of this bundle that later cards load (runningApp.ts) ---
    updateChessMode?: (mode: string) => void;
    updateRawPgn?: (pgn: string) => void;
    updateUserText?: (text: string) => void;
    updateChapterIdx?: (index: number) => void;
    updateCardKey?: (key: number) => void;
    refreshUserConfig?: () => void;

    // --- State that outlives a card (lifecycle.ts, card.ts, engineTransport.svelte.ts) ---
    __ANKI_CHESS_UNMOUNT__?: () => unknown;
    __ANKI_CHESS_OBSERVER__?: MutationObserver;
    __CHESS_CARD_KEY__?: number;
    __CHESS_LAST_CARD_ID__?: string;
    /** Chapter the card on screen was opened on */
    chapterIdx?: number;
    /** Active cloze ordinal, when the card on screen is a cloze card */
    cId?: string | null;
    __CHESS_WORKER__?: Worker;
    __CHESS_ENGINE_TYPE__?: string;
  }
}

export {};
