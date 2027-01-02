<script lang="ts">
  import '@lichess-org/chessground/assets/chessground.base.css';
  import '$scss/_components/_chessground.scss';

  import type { PuzzleScored } from '$Types/ChessStructs';
  import { GameStore } from '$stores/gameStore.svelte';
  import type { EngineStore } from '$stores/engineStore.svelte';
  import type { TimerStore } from '$stores/timerStore.svelte';

  import { getContext } from 'svelte';
  import { Spring } from 'svelte/motion';

  // Global Stores
  const gameStore = getContext<GameStore>('GAME_STORE');
  const engineStore = getContext<EngineStore>('ENGINE_STORE');
  const timerStore = getContext<TimerStore>('TIMER_STORE');
  import { spriteSheetImages } from '$utils/toolkit/importAssets';
  import { winChance } from '$features/pgn/evalText';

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

  // BORDER FLASH FIXME type for flash colours
  let flashState = $state<PuzzleScored>(null);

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

  // Not the older spring(): after a jump it can drop the next change, leaving the bar stuck
  const dividerSpring = new Spring(50, {
    stiffness: 0.1,
    damping: 0.7,
  });

  const diagEval = $derived.by(() => {
    const commentDiag = gameStore.currentMove
      ? gameStore.currentMove.commentDiag
      : gameStore.rootGame?.gameComment;

    if (!commentDiag) return null;

    const evMatch = commentDiag.eval;
    if (!evMatch) return null; // null (not false) so `diagEval ?? cachedEval` falls back
    let noarmalisedPercent = null;
    if (evMatch[0] === '#') {
      // Mate: #+ is White win (100%), #- is Black win (0%)
      noarmalisedPercent = evMatch.includes('-')
        ? gameStore.orientation === 'black'
          ? 0
          : 100
        : gameStore.orientation === 'black'
          ? 100
          : 0;
    } else {
      // Standard: "[%eval 0.35]"
      // Centipawns: the same conversion as the engine's scores
      const cp = parseFloat(evMatch) * 100;
      noarmalisedPercent = winChance(cp);
      noarmalisedPercent =
        gameStore.orientation === 'white' ? 100 - noarmalisedPercent : noarmalisedPercent;
    }
    if (typeof noarmalisedPercent !== 'number') return null;

    return noarmalisedPercent;
  });

  let cachedEval: number = 50;
  const visualDivider: number = $derived.by(() => {
    const showsEngine = isViewerMode || isAiEval;
    const isEngineEval = showsEngine && engineStore.engineAnalysis.has(gameStore.fen);
    const isTimerMode = timerBarActive;
    const isPgnEval = !engineStore.enabled && typeof diagEval === 'number';

    if (isTimerMode) {
      // A) Timer percent
      return timerStore.percent;
    } else if (gameStore.isCheckmate) {
      // B) The game is over: the engine has no move to score here
      cachedEval = gameStore.turn === gameStore.orientation[0] ? 100 : 0;
    } else if (gameStore.isDraw) {
      cachedEval = 50;
    } else if (isEngineEval) {
      // C) Engine eval
      const lines = engineStore.engineAnalysis.get(gameStore.fen)?.lines ?? [];
      const bestLine = lines.find((l) => l.id === 1);

      let evalPercent = diagEval ?? cachedEval;

      if (bestLine) {
        // normalize winChance to board orientation
        evalPercent =
          gameStore.orientation[0] === gameStore.turn
            ? 100 - bestLine.winChance
            : bestLine.winChance;
      }
      cachedEval = evalPercent;
    } else if (isPgnEval) {
      // D) %eval PGN diag
      cachedEval = diagEval;
    } else if (showsEngine && engineStore.enabled) {
      // The engine has nothing for this position: it hasn't reported yet (just after a
      // move), or it is paused and never analysed it. Use the eval saved on the move if
      // there is one, otherwise keep the bar where it is rather than dropping to the middle.
      if (typeof diagEval === 'number') cachedEval = diagEval;
    } else {
      cachedEval = 50;
    }
    // Hold the last known value while the opacity transition finishes
    return cachedEval;
  });

  // analysisMode class for board
  const analysisMode = $derived(
    gameStore.isCheckmate ||
      gameStore.isDraw ||
      (isViewerMode
        ? typeof diagEval === 'number' ||
          engineStore.enabled ||
          engineStore.engineAnalysis.has(gameStore.fen)
        : isAiEval),
  );

  // borderFlash class for board
  const borderFlash = $derived(flashState);

  // --- REACTIVE LOGIC ---

  // $effect(() => {
  //   $inspect(diagEval);
  // });

  // Sync the Spring to derived visualDivider
  let shouldHardSpring = false;
  $effect(() => {
    if (typeof visualDivider !== 'number') return;

    // Timer handles its own animation
    if (timerBarActive) return;

    const isInitialActivation = isViewerMode && analysisMode && !shouldHardSpring;
    dividerSpring.set(visualDivider, { instant: !!isInitialActivation });

    shouldHardSpring = analysisMode;
  });

  // Direct DOM mutation
  let evalFillNode: HTMLDivElement | undefined = $state();
  $effect(() => {
    // GUARD: Check if node exists AND is still physically in the document
    if (!evalFillNode || !evalFillNode.isConnected) return;
    let scale = (timerBarActive ? visualDivider : dividerSpring.current) / 100;

    // Calculate percentage in JS, apply directly to the node
    evalFillNode.style.transform = `translate3d(0, ${-100 + scale * 100}%, 0)`;
  });

  // A) : Handle Mistakes (Flash Red)
  $effect(() => {
    if (gameStore.mistakes) {
      // ie > 0
      triggerFlash('fail');
    }
  });
  // B) : Handle Timeout (Flash Red)
  $effect(() => {
    const timerFlash = timerStore.isOutOfTime;
    if (timerFlash) {
      triggerFlash('fail');
    }
  });
  // C) : Handle Puzzle Complete flash
  let cachedScore: PuzzleScored = null;
  $effect(() => {
    const currentScore = gameStore.puzzleScore;
    if (puzzleCompleteAndScored && currentScore) {
      if (cachedScore === currentScore) return;
      cachedScore = currentScore;
      triggerFlash(currentScore);
    }
  });

  /*
   ** --- Helper Functions ---
   */

  // trigger CSS animation replay
  function triggerFlash(type: PuzzleScored) {
    if (!gameStore.rootGame) return;
    flashState = mapColor(type) as PuzzleScored;
  }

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
    --border-flash-color: {flashState ? flashState : 'transparent'};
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
    class:border-flash={borderFlash}
    onanimationend={() => (flashState = null)}
  >
    <!-- Eval bar for border -->
    {#if timerBarActive || analysisMode}
      <div class="eval-bar top"></div>
      <div class="eval-track">
        <div class="eval-fill" bind:this={evalFillNode}></div>
      </div>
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

    .eval-bar.top {
      position: absolute;
      top: -$board-border-width;
      left: -$board-border-width;
      right: -$board-border-width;
      height: $board-border-width;
      background-color: var(--bar-top-color);
      border-radius: var(--border-radius-global) var(--border-radius-global) 0 0;
      z-index: 5;
      opacity: 0;
      transition: opacity 0.2s ease;
    }

    .eval-track {
      position: absolute;
      top: -$board-border-width; /* Extends through the top border */
      bottom: -$board-border-width; /* Extends through the bottom border */
      left: -$board-border-width; /* Shifts by border width */
      right: -$board-border-width;
      background-color: var(--bar-bottom-color);
      overflow: hidden;
      z-index: 6;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.2s ease;
      border-radius: var(--border-radius-global);

      .eval-fill {
        position: absolute;
        top: $board-border-width;
        left: 0;
        right: 0;
        height: calc(100% - $board-border-width);
        background-color: var(--bar-top-color);
        box-sizing: border-box;
        will-change: transform;

        /* Divider Element */
        &::before {
          content: '';
          position: absolute;
          top: -$board-border-width;
          left: 0;
          right: 0;
          height: $board-border-width;
          background-color: var(--bar-top-color);
        }

        /* Divider Element */
        &::after {
          content: '';
          position: absolute;
          bottom: 0;
          left: 0;
          right: 0;
          height: $board-border-width;
          background-color: var(--bar-divider-color); /*  */
          box-shadow: inset $shadow-main;
        }
      }
    }

    /* Eval/Timer Bars */
    &.analysisMode,
    &.timerMode {
      border-color: var(--bar-bottom-color);

      .eval-bar.top,
      .eval-track {
        opacity: 1;
      }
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
