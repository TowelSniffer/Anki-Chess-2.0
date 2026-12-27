<script lang="ts">
  import ChessgroundBoard from '$components/ChessgroundBoard.svelte';
  import ButtonsContainer from '$components/ButtonsContainer.svelte';
  import PromotePopup from '$components/PromotePopup.svelte';
  import PgnViewer from '$components/PgnViewer.svelte';
  import PlayerBar from '$components/PlayerBar.svelte';
  import GameProvider from '$components/Providers/GameProvider.svelte';
  import EngineAnalysis from '$components/EngineAnalysis.svelte';
  import HelpWrapper from '$components/HelpWrapper.svelte';
  import ErrorPopup from '$components/ErrorPopup.svelte';
  import DevMenu from '$components/DevMenu.svelte';
  import TemplateConfig from '$components/TemplateConfig.svelte';
  import ShortcutManager from '$components/uiUtility/ShortcutManager.svelte';
  import EditorSidebar from '$components/EditorSidebar.svelte';
  import { BOARD_THEMES } from '$features/board/themeData';

  import eruda from 'eruda';
  import { setContext } from 'svelte';
  import { RenderScan } from 'svelte-render-scan';
  import { userConfig } from '$stores/userConfig.svelte';

  let {
    rawPgn: initialRawPgn,
    boardMode: initialBoardMode,
    userText: initialUserText,
    chapterIdx: initialChapterIdx = 0,
    cardKey: initialCardKey = 0,
    isEditor = false,
  } = $props();

  // Card creation window shows the chapter sidebar inline; review gets a popup instead.
  // In dev, add ?review to the URL to preview the review layout.
  // svelte-ignore state_referenced_locally
  const isEditorWindow =
    isEditor || (import.meta.env.DEV && !new URLSearchParams(location.search).has('review'));
  setContext('IS_EDITOR_WINDOW', isEditorWindow);

  // svelte-ignore state_referenced_locally
  let boardMode = $state(initialBoardMode);
  // svelte-ignore state_referenced_locally
  let userText = $state(initialUserText);
  // svelte-ignore state_referenced_locally
  let rawPgn = $state(initialRawPgn);
  // svelte-ignore state_referenced_locally
  let chapterIdx = $state(initialChapterIdx);
  // Changes for each new card shown in review (see main.ts)
  // svelte-ignore state_referenced_locally
  let cardKey = $state(initialCardKey);

  if (userConfig.opts.webInspector) eruda.init();

  let isHelpOpen = $state(false);
  let showTemplateConfig = $state(false);

  const showInlineSidebar = $derived(isEditorWindow && boardMode === 'Viewer');

  let themeColors = $derived(BOARD_THEMES[userConfig.opts.boardTheme] || BOARD_THEMES['wood']);

  $effect(() => {
    $inspect(rawPgn);
  });

  $effect(() => {
    (window as any).updateChessMode = (newMode: string) => {
      if (boardMode !== newMode) boardMode = newMode as typeof boardMode;
      clearStates();
    };

    (window as any).updateRawPgn = (newPgn: string) => {
      if (rawPgn !== newPgn) rawPgn = newPgn;
      clearStates();
    };

    (window as any).updateUserText = (newText: string) => {
      if (userText !== newText) userText = newText;
      clearStates();
    };

    (window as any).updateChapterIdx = (newIdx: number) => {
      if (chapterIdx !== newIdx) chapterIdx = newIdx;
    };

    (window as any).updateCardKey = (newKey: number) => {
      if (cardKey !== newKey) cardKey = newKey;
    };

    // Re-reads the card's settings (window.USER_CONFIG) into this app's config store
    (window as any).refreshUserConfig = () => userConfig.refresh();

    return () => {
      delete (window as any).updateChessMode;
      delete (window as any).updateRawPgn;
      delete (window as any).updateUserText;
      delete (window as any).updateChapterIdx;
      delete (window as any).updateCardKey;
      delete (window as any).refreshUserConfig;
    };
  });

  // Player bars above and below the board (review only: the editor has its own layout)
  const showPlayerBars = $derived(userConfig.opts.playerBars && !isEditorWindow);
  $effect(() => {
    // Makes room for the bars in the board size formulas (see app.scss)
    document.documentElement.classList.toggle('player-bars', showPlayerBars);
    return () => document.documentElement.classList.remove('player-bars');
  });

  // Max Board Size setting: read by the board size formulas in _globals.scss
  $effect(() => {
    const size = Math.max(300, Number(userConfig.opts.maxBoardSize) || 1000);
    document.documentElement.style.setProperty('--board-max-size', `${size}px`);
    return () => document.documentElement.style.removeProperty('--board-max-size');
  });

  $effect(() => {
    // Automatically apply or remove the class on the body tag
    if (userConfig.opts.lightMode) {
      document.body.classList.add('light-theme');
    } else {
      document.body.classList.remove('light-theme');
    }
  });

  function clearStates() {
    if (showTemplateConfig) showTemplateConfig = false;
    if (isHelpOpen) isHelpOpen = false;
  }

  function toggleHelp() {
    if (showTemplateConfig) showTemplateConfig = false;
    isHelpOpen = !isHelpOpen;
  }

  function toggleConfig() {
    if (isHelpOpen) isHelpOpen = false;
    showTemplateConfig = !showTemplateConfig;
  }
</script>

{#if import.meta.env.DEV}
  <RenderScan />
{/if}

{#if showTemplateConfig}
  <!-- Dark backdrop to dim the rest of the app -->
  <div
    style="position: fixed; inset: 0; background: rgba(0, 0, 0, 0.6); display: flex; align-items: center; justify-content: center; z-index: 999999;"
    class="tappable"
  >
    <!-- 800x600 Modal Container (Matches Python QDialog) -->
    <div
      style="width: 800px; height: 600px; max-width: 95vw; max-height: 95vh; background: var(--surface-primary); border-radius: 8px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);"
      class="tappable"
    >
      <TemplateConfig onClose={clearStates} />
    </div>
  </div>
{/if}

<HelpWrapper bind:isHelpOpen />

<GameProvider {rawPgn} {boardMode} {chapterIdx} {cardKey}>
  {#if userConfig.opts.shortcuts}
    <ShortcutManager
      onToggleHelp={toggleHelp}
      onToggleSettings={toggleConfig}
      onClearStates={clearStates}
      isModalOpen={showTemplateConfig || isHelpOpen}
    />
  {/if}
  <ErrorPopup bind:isHelpOpen />
  <div id="container" class:is-editor={showInlineSidebar} style="--board-light: {themeColors.light}; --board-dark: {themeColors.dark};">
    <div id="commentBox">
      <div id="sticky-container">
        <div id="buttons-container">
          <ButtonsContainer
            onOpenSettings={toggleConfig}
            onOpenHelp={toggleHelp}
          />
        </div>
        <div id="analysis-container">
          <EngineAnalysis />
        </div>
      </div>
      {#if userText && (boardMode === 'Viewer' || (userConfig.opts.frontText && userText))}
        <div id="userTextContainer">
          <div id="textField">{@html userText}</div>
        </div>
      {/if}
      <div id="pgnViewer">
        <PgnViewer />
      </div>
    </div>
    <div id="board-container" class:player-bars={showPlayerBars}>
      {#if import.meta.env.DEV}
        <DevMenu />
      {/if}
      {#if showPlayerBars}
        <PlayerBar position="top" />
      {/if}
      <ChessgroundBoard />
      {#if showPlayerBars}
        <PlayerBar position="bottom" />
      {/if}
      <PromotePopup />
    </div>
    {#if showInlineSidebar}
      <EditorSidebar />
    {/if}
  </div>
</GameProvider>

<style lang="scss">
   #container {
    margin: 0;
    padding: 0px;
    gap: 4px;
    width: $app-max-width;
    grid-template-areas: 'one two';
    display: grid;
    grid-template-columns: auto auto;
    grid-template-rows: auto auto;
    justify-content: center;

    /* Expand the layout horizontally when in Editor Mode (landscape layout lives in the media query below) */
    &.is-editor {
      max-width: 1750px;
      width: 100vw;
      box-sizing: border-box;
      padding: 0 1rem;
    }

    #commentBox {
      grid-area: one;
      padding: 0px;
      width: $app-comment-box-width;
      box-shadow: var(--shadow-main);
      background: var(--surface-primary);
      color: var(--text-primary);
      border: var(--border-thin);
      border-radius: var(--border-radius-global);
      max-height: calc(var(--board-size) + $player-bar * 2);
      max-width: min(calc(var(--board-size) * 0.65), 500px);
      margin-top: 1px;
      overflow: scroll;
      box-sizing: border-box;

      #userTextContainer {
        @include flex-center;
        width: 100%;
        background: var(--surface-secondary);
        color: var(--text-primary);
        border-bottom: var(--border-thin);

        #textField {
          padding: 0.5em;
        }
      }

      #sticky-container {
        position: sticky;
        top: 0; /* Sticks to the top of the container when you scroll */
        z-index: 25;
        #buttons-container {
          @include flex-center;
          border-bottom: var(--border-thin);
          background: var(--surface-secondary);
          padding: 4px;
        }
      }

      #pgnViewer {
        scroll-margin-top: 100px;
        background: var(--surface-primary);
        display: grid;
        grid-template-columns: auto 1fr 1fr; /* 3-column layout */
        border-bottom: var(--border-thin);
      }
    }
    @media (orientation: portrait) {
      #commentBox {
        width: var(--board-size);
        height: calc(99dvh - var(--board-size) - $player-bar * 2 - 6px);
        min-height: 200px;
        max-width: 99dvw;
      }
    }
    #board-container {
      aspect-ratio: 1 / 1;
      /* Taller than wide with the player bars: as a square it would overflow phones */
      &.player-bars {
        aspect-ratio: auto;
      }
      contain: layout; /* Helps WebKit keep layout calculations isolated */
      grid-area: two;
    }
  }

  /*
   * Editor layout (landscape)
   * A wrapping flex row instead of a fixed grid: when the PGN viewer can't keep at least
   * $editor-pgn-min-width beside the board + sidebar, it drops onto its own full-width row
   * underneath them rather than being squeezed.
   * row-reverse + order keeps the visual order PGN | board | sidebar while making the PGN
   * viewer the last item, so it is the one that wraps. DOM/tab order is unchanged.
   * Sizes ($editor-*) and the board-size mixins live in scss/_globals.scss.
   */

  @media (orientation: landscape) {
    #container.is-editor {
      @include editor-board-size;

      display: flex;
      flex-direction: row-reverse;
      flex-wrap: wrap;
      justify-content: center;
      align-items: flex-start;
      gap: $editor-gap;
      padding-block: $editor-padding-y;
      /* body is a fixed-height centred box, so scroll here when the PGN viewer wraps below */
      max-height: 100dvh;
      overflow-y: auto;

      > :global(#editor-sidebar) {
        order: 1;
        flex: 0 0 $editor-sidebar-width;
        box-sizing: border-box; /* border included, so it's exactly $editor-sidebar-width wide */
        align-self: stretch; /* match board height */
        height: auto;
      }

      #board-container {
        order: 2;
        flex: 0 0 auto;
      }

      #commentBox {
        order: 3;
        flex: 1 1 $editor-pgn-min-width;
        min-width: $editor-pgn-min-width;
        width: auto;
        /* When wrapped below: span exactly board + sidebar (the row is centred, so it lines up) */
        max-width: calc(var(--board-size) + $editor-gap + $editor-sidebar-width);
        /* When beside the board: stretch to the row height so it matches the board */
        align-self: stretch;
        height: auto;
        margin-top: 0; /* keep top edge flush with the board */
      }
    }
  }

  /* Too narrow for board + sidebar side by side: stack everything like portrait */
  @media (orientation: landscape) and (max-width: 860px) {
    #container.is-editor {
      @include editor-board-size-stacked;
      flex-direction: column;
      flex-wrap: nowrap;
      justify-content: flex-start; /* centring vertically would push overflow above the scroll origin */
      align-items: center;

      #board-container {
        order: 1;
      }

      #commentBox {
        order: 2;
        flex: none;
        width: 100%;
        min-width: 0;
      }

      > :global(#editor-sidebar) {
        order: 3;
        flex: none;
        width: 100%;
        align-self: auto;
      }
    }
  }

  #container.is-editor:has(:global(.board-setup)) {
    @media (orientation: landscape) {
      @include editor-board-size-setup;
    }
    @media (orientation: landscape) and (max-width: 860px) {
      @include editor-board-size-setup-stacked;
    }
    @media (orientation: portrait) {
      @include editor-board-size-setup-stacked;
    }
  }

  @media (orientation: portrait) {
    #container {
      grid-template-areas:
        'two'
        'one';
      grid-template-columns: auto;
      grid-template-rows: auto auto;
      height: 99dvh;
      align-content: start;
      max-height: none;

      &.is-editor {
        grid-template-areas:
          'two'
          'one'
          'three';
        grid-template-columns: auto;
      }
    }
  }
</style>
