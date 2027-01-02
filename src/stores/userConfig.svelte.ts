import type { UserConfigOpts } from '$Types/UserConfig';
import defaultConfig from '$anki/templates/default_config.json';
import {
  handshake,
  isAddonBridgeCompatible,
  isAddonInstalled,
  isAnkiDesktop,
  REQUIRED_BRIDGE_VERSION,
} from '$anki/addon';
import {
  addonConfig,
  cardTemplateId,
  isEditorPage,
  savedCardConfig,
  windowMode,
} from '$anki/pageData';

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
          sessionStorage.setItem(this.#storageKey(key), String(value));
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
    const saved = addonConfig().editor_user_config;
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
    // Another card template may be on the page by now
    this.opts = this.#readConfigFromWindow();

    // Update legacy state tracking
    const saved = savedCardConfig();
    this.lastSavedState = saved ? ({ ...saved } as UserConfigOpts) : $state.snapshot(this.opts);

    this.#checkConnections();
  }

  // --- PRIVATE METHODS ---

  /** Changes made in review are kept for the session, per card template */
  #storageKey(key: string) {
    return `${cardTemplateId()}_${key}`;
  }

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
    const stored = sessionStorage.getItem(this.#storageKey(key));

    // Prioritise session storage
    if (stored !== null) {
      if (stored === 'true') return true as UserConfigOpts[K];
      if (stored === 'false') return false as UserConfigOpts[K];

      // Try to parse as number, otherwise fallback to the raw string
      const parsedNum = Number(stored);
      if (!isNaN(parsedNum)) return parsedNum as UserConfigOpts[K];

      return stored as UserConfigOpts[K];
    }

    return (savedCardConfig()?.[key] ?? defaultConfig[key]) as UserConfigOpts[K];
  }

  async #checkConnections() {
    // 1. Check if we are inside the Add-on Settings Dialog
    if (windowMode() === 'addon-settings') {
      this.hasAddon = true; // We know the add-on is running
      return; // Exit early! Do NOT fire the handshake here.
    }

    // 2. Normal Handshake for the anki Reviewer
    if (isAnkiDesktop()) {
      try {
        handshake(this.opts.addonEngineIndex ?? 0);
      } catch (e) {
        console.warn('Handshake skipped/failed.');
      }

      await new Promise((r) => setTimeout(r, 50));
      if (isAddonInstalled()) {
        if (!isAddonBridgeCompatible()) {
          // Add-on features would send messages it doesn't understand: leave them off
          console.warn(
            `AnkiChess: the companion add-on is older than this template needs (bridge v${REQUIRED_BRIDGE_VERSION}). Update it from Tools > Add-ons.`,
          );
          return;
        }
        this.hasAddon = true;
        // The editor window already loads these as its config
        if (!isEditorPage()) this.#applySavedEnginePrefs();
      }
    }
  }
}

export const userConfig = new UserConfig();
