import type { UserConfigOpts } from '$Types/UserConfig';
import defaultConfig from '$anki/default_config.json';
import { generateFrontHtml } from '$anki/ankiConnect';
import { copyToClipboard } from '$utils/toolkit/copyToClipboard';
import { isAddonBridgeCompatible, REQUIRED_BRIDGE_VERSION } from '$utils/toolkit/addonBridge';

export class UserConfig {
  opts = $state<UserConfigOpts>(this.#readConfigFromWindow());
  hasAddon = $state(false); // Is anki chess companion addon installed?
  lastSavedState = $state($state.snapshot(this.opts));

  constructor() {
    $effect.root(() => {
      // handle config changes
      $effect(() => {
        // Loop through options and update sessionStorage
        for (const [key, value] of Object.entries(this.opts)) {
          const getPrefixedKey = (key: string) =>
            `${window.CARD_CONFIG?.modelName ?? ''}_${window.CARD_CONFIG?.cardName ?? ''}_${key}`;
          sessionStorage.setItem(getPrefixedKey(key), String(value));
        }
      });
    });
  }

  /*
   * GETTERS
   */

  /**
   * Engine choices the addon remembers for the user, in its own config file
   * (_anki_chess_config.json), so they survive Anki restarts without saving a card's config.
   * They are shared by review and the PGN editor.
   */
  get enginePrefs() {
    return {
      addonEngineIndex: this.opts.addonEngineIndex,
      batchEngineIndex: this.opts.batchEngineIndex,
      batchMoveTime: this.opts.batchMoveTime,
    };
  }

  /** Applies the addon's remembered engine choices over the card's own config (review) */
  #applySavedEnginePrefs() {
    const saved = (window as any).__ADDON_CONFIG_STATE__?.editor_user_config;
    if (!saved) return;
    for (const key of Object.keys(this.enginePrefs) as (keyof UserConfig['enginePrefs'])[]) {
      const value = saved[key];
      if (typeof value !== 'number' || this.opts[key] === value) continue;
      this.opts[key] = value;
      // Not an unsaved change to the card's config
      if (this.lastSavedState) this.lastSavedState[key] = value;
    }
  }

  get editorOptions() {
    // Saved Config options for Editor window
    return {
      addonEngineIndex: this.opts.addonEngineIndex,
      analysisTime: this.opts.analysisTime,
      analysisLines: this.opts.analysisLines,
      batchEngineIndex: this.opts.batchEngineIndex,
      batchMoveTime: this.opts.batchMoveTime,
    };
  }

  get saveDue(): boolean {
    return JSON.stringify($state.snapshot(this.opts)) !== JSON.stringify(this.lastSavedState);
  }

  // --- METHODS ---

  refresh() {
    // Force a re-read of window.USER_CONFIG and window.CARD_CONFIG
    this.opts = this.#readConfigFromWindow();

    // Update legacy state tracking
    if (typeof window !== 'undefined' && window.USER_CONFIG) {
      this.lastSavedState = { ...window.USER_CONFIG } as UserConfigOpts;
    } else if (typeof window !== 'undefined') {
      this.lastSavedState = $state.snapshot(this.opts);
    }

    this.#checkConnections();
  }

  // --- PRIVATE METHODS ---

  // --- Centralized Config Reader ---
  #readConfigFromWindow(): UserConfigOpts {
    const newOpts: Partial<UserConfigOpts> = {};

    // We iterate over the default keys to ensure we grab everything
    (Object.keys(defaultConfig) as Array<keyof UserConfigOpts>).forEach((key) => {
      (newOpts as any)[key] = this.#getConfigValue(key);
    });

    return newOpts as UserConfigOpts;
  }

  #getConfigValue<K extends keyof UserConfigOpts>(key: K): UserConfigOpts[K] {
    const model = window.CARD_CONFIG?.modelName ?? '';
    const card = window.CARD_CONFIG?.cardName ?? '';
    const prefix = typeof window !== 'undefined' ? `${model}_${card}_` : '';
    const storageKey = `${prefix}${key}`;

    const stored =
      typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(storageKey) : null;

    // Prioritise session storage
    if (stored !== null) {
      if (stored === 'true') return true as UserConfigOpts[K];
      if (stored === 'false') return false as UserConfigOpts[K];

      // Try to parse as number, otherwise fallback to the raw string
      const parsedNum = Number(stored);
      if (!isNaN(parsedNum)) return parsedNum as UserConfigOpts[K];

      return stored as UserConfigOpts[K];
    }

    return (window.USER_CONFIG?.[key] ?? defaultConfig[key]) as UserConfigOpts[K];
  }

  async #checkConnections() {
    // 1. Check if we are inside the Add-on Settings Dialog
    const root = typeof document !== 'undefined' ? document.getElementById('chessRs-root') : null;
    if (root && root.getAttribute('data-mode') === 'addon-settings') {
      this.hasAddon = true; // We know the add-on is running
      return; // Exit early! Do NOT fire the handshake here.
    }

    // 2. Normal Handshake for the anki Reviewer
    const w = window as any;
    if (typeof w.pycmd !== 'undefined') {
      try {
        const engineInx = this.opts.addonEngineIndex ?? 0;
        w.pycmd(`chessRs:handshake:${engineInx}`);
      } catch (e) {
        console.warn('Handshake skipped/failed.');
      }

      await new Promise((r) => setTimeout(r, 50));
      if (w.ANKI_CHESS_ADDON_INSTALLED === true) {
        if (!isAddonBridgeCompatible()) {
          // Add-on features would send messages it doesn't understand: leave them off
          console.warn(
            `AnkiChess: the companion add-on is older than this template needs (bridge v${REQUIRED_BRIDGE_VERSION}). Update it from Tools > Add-ons.`,
          );
          return;
        }
        this.hasAddon = true;
        // The editor window already loads these as its config
        if (!w.__ANKI_DECKS__) this.#applySavedEnginePrefs();
      }
    }
  }

  async save() {
    if (typeof window === 'undefined') return;

    this.lastSavedState = $state.snapshot(this.opts);

    // --- STRATEGY 1: chessRs companion addon ---
    if (this.hasAddon) {
      // We send just the config. Python can figure out the current model.
      const payload = JSON.stringify({
        config: this.lastSavedState,
        cardName: window.CARD_CONFIG?.cardName,
      });
      pycmd(`chessRs:saveConfig:${payload}`);
      return;
    }

    // --- STRATEGY 2: Clipboard (Mobile/Manual) ---
    console.warn('No connection found. Settings copied to clipboard.');
    const clipboardString = generateFrontHtml(this.lastSavedState);
    copyToClipboard(clipboardString);
  }
}

export const userConfig = new UserConfig();
