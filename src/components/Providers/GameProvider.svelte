<script lang="ts">
  import type { UserConfigOpts } from '$Types/UserConfig';
  import type { BoardModes } from '$Types/ChessStructs';

  import { setContext, onDestroy } from 'svelte';
  import { DEFAULT_POSITION } from 'chess.js';

  import { GameStore } from '$stores/gameStore.svelte';
  import { EngineStore } from '$stores/engineStore.svelte';
  import { TimerStore } from '$stores/timerStore.svelte';
  import { userConfig } from '$stores/userConfig.svelte';
  import defaultConfig from '$anki/default_config.json';
  import { opensEngineCard } from '$features/pgn/pgnMulti';

  let {
    rawPgn,
    boardMode,
    chapterIdx = 0,
    cardKey = 0,
    configOverride = null,
    persist = true,
    children,
  }: {
    rawPgn: string;
    boardMode: BoardModes; // Or your BoardModes type
    chapterIdx?: number;
    /** Changes for each new card shown in review, so a card identical to the last reloads */
    cardKey?: number;
    configOverride?: Partial<UserConfigOpts> | null;
    persist?: boolean;
    children: any;
  } = $props();

  /*
   * Set Board Modes
   */

  const getPgn = $derived(rawPgn ?? DEFAULT_POSITION);
  const getBoardMode = $derived.by(() => {
    let currentMode = boardMode;
    // --- Study mode ---
    const isStudy = currentMode === 'Puzzle' && userConfig.opts.playBothSides;
    if (isStudy) currentMode = 'Study';

    const isAi = currentMode !== 'Viewer' && opensEngineCard(getPgn, chapterIdx);
    if (isAi) currentMode = 'AI';
    return currentMode;
  });

  function getConfig() {
    return configOverride; // Reads the shared 'count'
  }

  if (!getConfig()) userConfig.refresh();
  const config = $derived.by(() => {
    if (!configOverride) return userConfig.opts;
    // Merge default userConfig with specific overrides
    return { ...defaultConfig, ...configOverride } as UserConfigOpts;
  });

  // Instantiate the stores
  const engineStore = new EngineStore(
    () => config,
    () => getBoardMode,
  );
  const timerStore = new TimerStore(
    () => config,
    () => getBoardMode,
  );
  const gameStore = new GameStore(
    () => getPgn,
    () => getBoardMode,
    () => chapterIdx,
    () => config,
    () => persist,
    () => cardKey,
    engineStore,
    timerStore,
  );

  // --- centralized cleanup ---
  function forceTeardown() {
    // purge orphaned dropdowns and modals from document.body.
    document.querySelectorAll('.menu, .modal-backdrop, .nagTooltip, .global, .global-tooltip').forEach((el) => {
      el.remove();
    });
    gameStore.destroy();
    engineStore.destroy();
    timerStore.destroy();
    if (typeof (window as any).__SHORTCUT_TEARDOWN__ === 'function') {
      (window as any).__SHORTCUT_TEARDOWN__();
    }
  }

  // Attach to window so it survives the IIFE reset on card flip
  (window as any).__ANKI_CHESS_TEARDOWN__ = forceTeardown;

  // Set Stores in context so child components can access them
  setContext('GAME_STORE', gameStore);
  if (import.meta.env.DEV) (window as any).gameStore = gameStore;
  setContext('ENGINE_STORE', engineStore);
  setContext('TIMER_STORE', timerStore);

  // Cleanup
  onDestroy(() => {
    gameStore.destroy();
    engineStore.destroy();
    timerStore.destroy();
  });
</script>
{@render children()}


