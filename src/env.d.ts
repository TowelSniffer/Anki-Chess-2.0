import type { UserConfigOpts } from '$Types/UserConfig';

declare global {
  interface Window {
    mountChess?: () => void;
    USER_CONFIG?: Partial<UserConfigOpts>;
    CARD_CONFIG?: {
      modelName: string;
      cardName: string;
    };
    updateChessMode?: (mode: string) => void;
    updateRawPgn?: (pgn: string) => void;
    /** Called by the add-on's Lichess window with the id of the study to import */
    receiveStudy?: (id: string) => void;

    // Card state (set in main.ts per card)
    chapterIdx?: number;
    /** Active cloze ordinal, when the card is a cloze card */
    cId?: string | null;

    // Card creation window (PGN editor) only
    __EDITOR_PGN__?: string;
    /** Chapter the editor opens on */
    __EDITOR_CHAPTER__?: number;
    /** Identifies this editor window to the addon */
    __EDITOR_DIALOG_ID__?: string;
    /** Set when the editor was opened on an existing note: Save updates it instead of adding */
    __EDITOR_NOTE__?: {
      id: number;
      mod: number;
      noteType: string;
      deck: string;
      isCloze: boolean;
      clozeField: string;
    };
    __ANKI_DECKS__?: string[];
    /** The import window's saved state (see GameImporter.svelte) */
    __LAST_IMPORT__?: {
      tab?: string;
      user?: string;
      platform?: 'lichess' | 'chesscom';
      games?: unknown[] | string;
      filters?: Record<string, unknown>;
      studyQuery?: string;
      token?: string;
    };
  }
  const showAnswer: () => void | any;
  const AnkiDroidJS: () => void | any;
  const pycmd: (command: string) => void | any;
}

// Chromium's VirtualKeyboard API attribute (used on inline-editable comments)
declare module 'svelte/elements' {
  interface HTMLAttributes<T> {
    virtualkeyboardpolicy?: 'auto' | 'manual';
  }
}

export {};
