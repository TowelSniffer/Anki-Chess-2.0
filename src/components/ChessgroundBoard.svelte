<script lang="ts">
  import '@lichess-org/chessground/assets/chessground.base.css';
  import '$scss/_components/_chessground.scss';

  import type { PuzzleScored } from '$Types/ChessStructs';
  import { GameStore } from '$stores/gameStore.svelte';
  import type { EngineStore } from '$stores/engineStore.svelte';
  import type { TimerStore } from '$stores/timerStore.svelte';

  import { getContext } from 'svelte';
  import BorderBar from './BorderBar.svelte';
  import EvalBar from './EvalBar.svelte';

  // Global Stores
  const gameStore = getContext<GameStore>('GAME_STORE');
  const engineStore = getContext<EngineStore>('ENGINE_STORE');
  const timerStore = getContext<TimerStore>('TIMER_STORE');
  import { spriteSheetImages } from '$utils/toolkit/importAssets';
  import { savedWinChance } from '$features/pgn/evalText';

  // Map logical strings for border, divider and flash
  const THEME_COLORS: Record<string, string> = {
    white: '#eaeaea',
    black: '#0f0f0f',
    draw: '#c0c0c0',
    divider: '#778899', // lightslategray
    fail: 'var(--status-fail)',
    pass: 'var(--status-pass)',
    perfect: 'var(--status-perfect)',
    transparent: 'transparent',
  };

  const mapColor = (colorKey: PuzzleScored | string | undefined) => {
    if (!colorKey) return 'transparent';
    return THEME_COLORS[colorKey] || colorKey;
  };

  /*
   * DERIVATIONS
   */

  // --- Piece Theme ---

  const config = $derived(gameStore.getUserConfig);

  // Reactively fetch the selected theme dictionary
  const currentSprite = $derived(spriteSheetImages[config.pieceTheme || 'merida']);

  // --- Board State ---

  // Board Modes
  const isPuzzleMode = $derived(gameStore.boardMode === 'Puzzle');
  const isStudyMode = $derived(gameStore.boardMode === 'Study');
  const isViewerMode = $derived(gameStore.boardMode === 'Viewer');
  const isAiMode = $derived(gameStore.boardMode === 'AI');

  // Puzzle state
  const puzzleInProgress = $derived(!gameStore.isPuzzleComplete);
  const puzzleCompleteAndScored = $derived(gameStore.isPuzzleComplete && !!gameStore.puzzleScore);
  // The timer bar on the border runs while the puzzle is being solved. Once it is scored the
  // border shows the score colour instead of the bar frozen where the clock stopped.
  const timerBarActive = $derived(timerStore.visible && !puzzleCompleteAndScored);
  const isRandomPuzzle = $derived(config.randomOrientation && isPuzzleMode);

  // AI mode and checkmate/draw
  const isAiEval = $derived(isAiMode && config.aiEval && !gameStore.isGameOver);
  const isAIGameOver = $derived(isAiMode && gameStore.isGameOver);

  // --- Border Color ---

  const boardBorderColor = $derived.by(() => {
    let color = gameStore.puzzleScore ?? gameStore.playerColor;

    if (puzzleInProgress) color = isRandomPuzzle ? 'draw' : gameStore.playerColor;
    else if (puzzleCompleteAndScored) color = gameStore.puzzleScore!;
    else if (isStudyMode) color = gameStore.turn === 'w' ? 'white' : 'black';
    else if (isAIGameOver) {
      if (gameStore.isCheckmate)
        color = gameStore.turn !== gameStore.playerColor[0] ? 'pass' : 'fail';
      else color = 'draw';
    }

    return mapColor(color);
  });

  // --- Interactive Border ---

  const barBottomColor = $derived.by(() => {
    let color: string = gameStore.orientation;
    if (isRandomPuzzle) color = 'draw';
    else if (isStudyMode) color = gameStore.turn === 'w' ? 'white' : 'black';
    return mapColor(color);
  });

  const barTopColor = $derived.by(() => {
    if (isRandomPuzzle) return mapColor('fail');
    let color = gameStore.orientation === 'white' ? 'black' : 'white';
    if (isStudyMode) color = gameStore.turn === 'w' ? 'black' : 'white';
    return mapColor(color);
  });

  const barDividerColor = $derived.by(() => {
    const color = !isViewerMode
      ? gameStore.isPuzzleComplete
        ? boardBorderColor
        : 'grey'
      : gameStore.puzzleScore
        ? gameStore.puzzleScore
        : 'divider';
    return mapColor(color);
  });

  // --- Evaluation bar ---

  /** White's winning chance (0-100) as saved in the PGN for the open position */
  const savedShare = $derived(savedWinChance(gameStore.savedEval));

  /** White's winning chance (0-100), or null while the engine has yet to score the position */
  const whiteShare = $derived.by((): number | null => {
    // The game is over: the engine has no move to score here
    if (gameStore.isCheckmate) return gameStore.turn === 'w' ? 0 : 100;
    if (gameStore.isDraw) return 50;

    const showsEngine = isViewerMode || isAiEval;
    const analysis = showsEngine ? engineStore.engineAnalysis.get(gameStore.fen) : undefined;
    const best = analysis?.lines.find((line) => line.id === 1);
    if (best) return gameStore.turn === 'w' ? best.winChance : 100 - best.winChance;
    if (savedShare !== null) return savedShare;

    // Just after a move, or paused on a position it never analysed
    const isWaiting = showsEngine && (engineStore.enabled || !!analysis);
    return isWaiting ? null : 50;
  });

  // analysisMode class for board
  const analysisMode = $derived(
    gameStore.isCheckmate ||
      gameStore.isDraw ||
      (isViewerMode
        ? savedShare !== null ||
          engineStore.enabled ||
          engineStore.engineAnalysis.has(gameStore.fen)
        : isAiEval),
  );

  /**
   * Notes the selected square as a click begins, for handleSelect in cgInstance.ts. By the time
   * Chessground reports the click (it does so later, on a timer) the selection has changed.
   */
  function rememberSelection(): void {
    gameStore.selectedBeforeClick = gameStore.cg?.state.selected;
  }

  function handleWheel(e: WheelEvent): void {
    // e.preventDefault();
    if (e.deltaY < 0) {
      // Scroll Up
      gameStore.prev();
    } else {
      // Scroll Down
      gameStore.next();
    }
  }
</script>

<div
  style="display: contents;
    --border-color: {boardBorderColor};
    --border-flash-color: {mapColor(gameStore.borderFlash)};
    --bar-bottom-color: {barBottomColor};
    --bar-top-color: {barTopColor};
    --bar-divider-color: {barDividerColor};
    "
>
  <div
    style:--theme-sprite="url('{currentSprite}')"
    class="board-wrapper"
    class:analysisMode
    class:timerMode={timerBarActive}
    class:border-flash={gameStore.borderFlash}
    onanimationend={() => (gameStore.borderFlash = null)}
  >
    {#if timerBarActive}
      <BorderBar percent={timerStore.percent} />
    {:else if analysisMode}
      <EvalBar
        {whiteShare}
        isWhiteOnTop={gameStore.orientation === 'black'}
        slidesIn={!isViewerMode}
      />
    {/if}

    <div
      id="board"
      role="application"
      aria-label="Chess Board"
      class:tappable={!gameStore.viewOnly}
      use:gameStore.loadCgInstance
      onpointerdown={rememberSelection}
      onwheel={isViewerMode ? handleWheel : null}
      class:view-only={gameStore.viewOnly}
    ></div>
  </div>
</div>

<style lang="scss">
  /* Register properties to allow transitions */
  @property --bar-top-color {
    syntax: '<color>';
    inherits: true;
    initial-value: white;
  }

  @property --bar-bottom-color {
    syntax: '<color>';
    inherits: true;
    initial-value: black;
  }

  @keyframes borderFlash {
    0% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }

  .board-wrapper {
    position: relative;
    width: var(--board-size);
    height: var(--board-size);
    border-radius: var(--border-radius-global);
    border: $board-border-width solid var(--border-color, #c0c0c0);
    @include border-shadow(var(--bar-divider-color));
    box-sizing: border-box;
    background-color: var(--border-color, #c0c0c0);
    transition: border-color 0.3s ease;

    /* Flash Animation */
    &::after {
      content: '';
      position: absolute;
      inset: -$board-border-width;
      border-radius: inherit;
      box-shadow: 0 0 12px 6px var(--border-flash-color);
      opacity: 0;
      pointer-events: none;
      z-index: 10;
    }
    &.border-flash::after {
      animation: borderFlash 0.5s ease-out;
    }

    /* Eval/Timer Bars */
    &.analysisMode,
    &.timerMode {
      border-color: var(--bar-bottom-color);
    }
  }

  #board {
    /* Chessground needs to fill the wrapper */
    width: 100%;
    height: 100%;
    cursor: pointer;
    position: relative; /* Required for z-index to work reliably */
    z-index: 7;
    outline: 1px solid #708090;
    border-radius: 4px;

    &.view-only {
      cursor: not-allowed;
      :global(piece) {
        cursor: not-allowed !important;
        pointer-events: none !important;
      }
      :global(square) {
        cursor: not-allowed !important;
      }
    }
  }
</style>
