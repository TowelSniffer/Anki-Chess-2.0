<script lang="ts">
  import { isPuzzleMode } from '$features/chessJs/boardModes';
  import Dropdown from '$components/uiUtility/Dropdown.svelte';
  // Import the specific icons as components
  import IconDevBoard from '~icons/material-symbols/developer-board-sharp';
  import IconFirstPage from '~icons/material-symbols/first-page-sharp';
  import IconLastPage from '~icons/material-symbols/last-page-sharp';
  import IconArrowLeft from '~icons/material-symbols/keyboard-arrow-left';
  import IconArrowRight from '~icons/material-symbols/keyboard-arrow-right';
  import IconSync from '~icons/material-symbols/sync-sharp';
  import IconDevBoardOff from '~icons/material-symbols/developer-board-off-sharp';
  import IconFlip from '~icons/material-symbols/flip-sharp';
  import IconHelp from '~icons/material-symbols/help-sharp';
  import IconPlayCircle from '~icons/material-symbols/play-circle-sharp';
  import IconMenu from '~icons/material-symbols/menu';
  import IconReplay from '~icons/material-symbols/replay';
  import IconDownload from '~icons/material-symbols/download';
  import IconExplorer from '~icons/material-symbols/menu-book-sharp';

  import GameImporter from './GameImporter.svelte';
  import ChapterPopup from './ChapterPopup.svelte';
  import IconChapters from '~icons/material-symbols/format-list-bulleted';

  import { getOptionsData } from '$utils/configs/menu';
  import { getContext } from 'svelte';
  import { openExplorer } from '$anki/actions';
  import { onStudySent } from '$anki/addon';
  import { isEditorPage } from '$anki/pageData';
  import { shortcutTip } from '$features/shortcuts/shortcutTip';
  const isEditorWindow = getContext<boolean>('IS_EDITOR_WINDOW') ?? false;

  import type { GameStore } from '$stores/gameStore.svelte';
  import type { EngineStore } from '$stores/engineStore.svelte';

  let {
    onOpenSettings,
    onOpenHelp,
  }: {
    onOpenSettings?: () => void;
    onOpenHelp?: () => void;
  } = $props();

  // Retrieve Stores created by the parent
  const gameStore = getContext<GameStore>('GAME_STORE');
  const engineStore = getContext<EngineStore>('ENGINE_STORE');

  let showImporter = $state(false);
  /** The study sent from the add-on's Lichess window, for the import window to open */
  let sentStudy = $state.raw<{ id: string } | null>(null);
  $effect(() => {
    if (!isEditorWindow) return;
    return onStudySent((id) => {
      sentStudy = { id };
      showImporter = true;
    });
  });
  let showChapters = $state(false);

  /*
   *  DERIVED VARIABLES
   */

  // Derive the menu data
  const optionsMenuData = $derived(
    getOptionsData(
      () => {
        if (onOpenHelp) onOpenHelp();
      },
      () => {
        if (onOpenSettings) onOpenSettings();
      },
      gameStore,
    ),
  );

  const isViewerMode = $derived(gameStore.boardMode === 'Viewer');
  // Review only: the card creation window has the chapter sidebar inline
  const showChaptersButton = $derived(
    !isEditorWindow && isViewerMode && gameStore.playlistCache.length > 1,
  );
  const canGoBack = $derived(gameStore.hasPrev);
  const canGoForward = $derived(gameStore.hasNext);

  /*
   *  HELPERS
   */

  function flipPgn() {
    gameStore.toggleOrientation();
  }
</script>

{#if isPuzzleMode(gameStore.boardMode)}
  <button class="iconBtn" disabled={!canGoBack} onclick={() => gameStore.reset()}>
    <span class="md-small">
      <IconReplay />
    </span>
  </button>
  <button
    class="iconBtn"
    disabled={gameStore.isPuzzleComplete}
    onclick={() => gameStore.showHint()}
    title="Show Hint"
  >
    <span class="md-small">
      <IconHelp />
    </span>
  </button>

  <button
    class="iconBtn"
    disabled={gameStore.isPuzzleComplete}
    onclick={() => gameStore.viewSolution()}
    title="View Solution"
  >
    <span class="md-small">
      <IconPlayCircle />
    </span>
  </button>

{:else if isViewerMode}

  {#if isEditorPage() || import.meta.env.DEV}
    <button class="iconBtn" title="Import Game" onclick={() => (showImporter = true)}>
      <span class="md-small">
        <IconDownload />
      </span>
    </button>
    <button
      class="iconBtn"
      title={gameStore.currentOpening
        ? `Opening Explorer: ${gameStore.currentOpening}`
        : 'Opening Explorer'}
      onclick={() => openExplorer(gameStore.currentOpening)}
    >
      <span class="md-small">
        <IconExplorer />
      </span>
    </button>
  {/if}

  {#if showChaptersButton}
    <button
      class="iconBtn"
      title="Chapters ({gameStore.playlistCache.length})"
      onclick={() => (showChapters = true)}
    >
      <span class="md-small">
        <IconChapters />
      </span>
    </button>
  {/if}

  <button
    class="iconBtn"
    title={shortcutTip('Go to Start', 'resetBoard')}
    disabled={!canGoBack}
    onclick={() => gameStore.reset()}
  >
    <span class="md-large">
      <IconFirstPage />
    </span>
  </button>

  <button
    class="iconBtn"
    title={shortcutTip('Previous Move', 'prevMove')}
    disabled={!canGoBack}
    onclick={() => gameStore.prev()}
  >
    <span class="md-large">
      <IconArrowLeft />
    </span>
  </button>

  <button
    class="iconBtn"
    title={shortcutTip('Next Move', 'nextMove')}
    disabled={!canGoForward}
    onclick={() => gameStore.next()}
  >
    <span class="md-large">
      <IconArrowRight />
    </span>
  </button>

  <button class="iconBtn" title="Go to End" disabled={!canGoForward} onclick={() => gameStore.last()}>
    <span class="md-large">
      <IconLastPage />
    </span>
  </button>

  <button
    class="iconBtn"
    class:active-toggle={engineStore.enabled}
    disabled={!!engineStore.loadingPromise}
    title={shortcutTip(engineStore.enabled ? 'Turn Engine Off' : 'Turn Engine On', 'engineToggle')}
    onclick={() => {
      const enginePos = {
        fen: gameStore.fen,
        startFen: gameStore.startFen,
        uciMoves: gameStore.currentMove?.historyUci || '',
      };
      engineStore.toggle(enginePos);
    }}
  >
    {#if engineStore.loadingPromise}
      <span class="md-small icon-spin"><IconSync /></span>
    {:else if engineStore.enabled}
      <span class="md-small"><IconDevBoard /></span>
    {:else}
      <span class="md-small"><IconDevBoardOff /></span>
    {/if}
  </button>
{/if}
<button class="iconBtn" title={shortcutTip('Flip Board', 'flipBoard')} onclick={flipPgn}>
    <span
      class="flipPgnIcon
      md-small"
      class:flipped={gameStore.isFlipped}
    >
      <IconFlip />
    </span>
  </button>

<Dropdown icon={IconMenu} items={optionsMenuData} position="bottom-right" />

{#if showImporter}
  <GameImporter {sentStudy} onClose={() => ((showImporter = false), (sentStudy = null))} />
{/if}

{#if showChapters && showChaptersButton}
  <ChapterPopup onClose={() => (showChapters = false)} />
{/if}

<style lang="scss">
  /* Animation for when the analysis toggle button is loading */
  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(-360deg);
    }
  }

  button {
    @include icon-btn;

    &.iconBtn {
      span {
        &.icon-spin {
          animation: spin 1s linear infinite;
        }
        &.flipPgnIcon {
          transition: transform 0.3s ease-in-out;
          transform: rotate(270deg);

          &.flipped {
            transform: rotate(90deg);
          }
        }
      }
    }
  }
</style>
