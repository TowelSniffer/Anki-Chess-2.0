<script lang="ts">
  import type { UserConfigOpts } from '$Types/UserConfig';
  import type { BoardModes } from '$Types/ChessStructs';

  import { setContext, onDestroy } from 'svelte';
  import { DEFAULT_POSITION } from 'chess.js';

  import { GameStore } from '$stores/gameStore.svelte';
  import { EngineStore } from '$stores/engineStore.svelte';
  import { TimerStore } from '$stores/timerStore.svelte';
  import { userConfig } from '$stores/userConfig.svelte';
  import defaultConfig from '$anki/templates/default_config.json';

  let {
    rawPgn,
    boardMode,
    chapterIdx = 0,
    configOverride = null,
    persist = true,
    gameStore = $bindable(),
    children,
  }: {
    /** The card to start with: these aren't followed. Later ones go to gameStore.showCard. */
    rawPgn: string;
    boardMode: BoardModes;
    chapterIdx?: number;
    configOverride?: Partial<UserConfigOpts> | null;
    persist?: boolean;
    gameStore?: GameStore;
    children: any;
  } = $props();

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
  // svelte-ignore state_referenced_locally
  const card = { rawPgn: rawPgn ?? DEFAULT_POSITION, boardMode, chapterIdx };
  let game: GameStore | undefined;
  // The engine and the clock are there first: the game stops both as it starts
  const getBoardMode = () => game?.boardMode ?? card.boardMode;
  const engineStore = new EngineStore(() => config, getBoardMode);
  const timerStore = new TimerStore(() => config, getBoardMode);
  game = new GameStore(card, () => config, () => persist, engineStore, timerStore);
  gameStore = game;

  // Set Stores in context so child components can access them
  setContext('GAME_STORE', game);
  if (import.meta.env.DEV) (window as any).gameStore = game;
  setContext('ENGINE_STORE', engineStore);
  setContext('TIMER_STORE', timerStore);

  // Runs when Anki takes the card away too (see anki/lifecycle.ts)
  onDestroy(() => {
    game.destroy();
    engineStore.destroy();
    timerStore.destroy();
  });
</script>
{@render children()}


