<script lang="ts">
  import { shortcutTip } from '$features/shortcuts/shortcutTip';
  import type { GameStore } from '$stores/gameStore.svelte';
  import type { EngineStore } from '$stores/engineStore.svelte';

  import { safeSlide } from '$utils/toolkit/SvelteToolbox.svelte';
  import { getContext } from 'svelte';

  import Dropdown from '$components/uiUtility/Dropdown.svelte';
  import AdaptiveTreeModal from '$components/uiUtility/AdaptiveTreeModal.svelte';

  import IconMenu from '~icons/material-symbols/menu';
  import IconPause from '~icons/material-symbols/pause';
  import IconPlay from '~icons/material-symbols/play-arrow';

  const gameStore = getContext<GameStore>('GAME_STORE');
  const engineStore = getContext<EngineStore>('ENGINE_STORE');

  import { getEngineOptionsData } from '$utils/configs/menu';

  let { showAdaptiveModal = $bindable(false) } = $props();

  const aiMode = $derived(gameStore.boardMode === 'AI');
  const turn = $derived(gameStore.turn);
  let isBuildingTree = $state(false);

  const engineOptionsData = $derived(
    getEngineOptionsData(gameStore, () => (showAdaptiveModal = true)),
  );

  const isMCTS = $derived(engineStore.isMCTS);

  /**
   *   --- Helpers ---
   */

  async function executeAdaptiveTree(params: any) {
    isBuildingTree = true;
    try {
      await gameStore.buildAdaptiveTree(
        params.maxDepth,
        params.moveTime,
        params.cpMargin,
        params.heroOnly,
        params.heroColor,
        params.engineIndex,
      );
    } finally {
      isBuildingTree = false;
    }
  }

  function isWhiteAdv(fen: string, idx: number = 0) {
    const analysis = engineStore.getCachedAnalysis(fen);
    const winChance = analysis?.lines?.[idx]?.winChance;
    return (
      (winChance && winChance > 50 && turn === 'w') ||
      (winChance !== undefined && winChance < 50 && turn === 'b') ||
      (gameStore.isCheckmate && turn === 'b')
    );
  }

  function formatNodes(nodes: number) {
    if (nodes >= 1_000_000) return `${(nodes / 1_000_000).toFixed(1)}m`;
    if (nodes >= 1_000) return `${(nodes / 1_000).toFixed(1)}k`;
    return `${nodes}`;
  }

  // Helper to format score (+0.5, -1.2, M3)
  function formatScore(line: any) {
    if (line.isMate) {
      return `M${Math.abs(line.scoreNormalized)}`;
    }
    const val = line.scoreNormalized / 100;
    const decimals = Math.abs(val) > 10 ? 1 : 2;
    return val > 0 ? `+${val.toFixed(decimals)}` : `${val.toFixed(decimals)}`;
  }

  function formatNps(nps: number) {
    if (nps >= 1_000_000) return `${(nps / 1_000_000).toFixed(2)} MN/s`;
    if (nps >= 1_000) return `${(nps / 1_000).toFixed(1)} kN/s`;
    return `${nps} N/s`;
  }
</script>

{#if engineStore?.enabled}
  {@const analysis = engineStore.engineAnalysis.get(gameStore.fen)}
  {@const nps = gameStore.isGameOver || engineStore.paused ? 0 : analysis?.nps}
  <div class="engine-container" transition:safeSlide={{ duration: 300 }}>
    <div class="controls">
      <div class="engine-info">
        {engineStore.getEngineName} ({engineStore.activeEngineType})
        {#if nps}
          &bull; {formatNps(nps)}
        {/if}
      </div>
      {#if !aiMode}
        <span>
          <button
            class="iconBtn"
            onclick={() => {
              const enginePos = {
                fen: gameStore.fen,
                startFen: gameStore.startFen,
                uciMoves: gameStore.currentMove?.historyUci || '',
              };
              engineStore.toggleAnalysis(enginePos);
            }}
            title={shortcutTip('Toggle Pause', 'enginePause')}
          >
            <span class="md-small">
              {#if engineStore.paused}
                <IconPlay />
              {:else}
                <IconPause />
              {/if}
            </span>
          </button>
          <Dropdown
            icon={IconMenu}
            items={engineOptionsData}
            position="bottom-right"
            variant="iconOnly"
          />
        </span>
      {/if}
    </div>
    {#if analysis?.lines.length || engineStore.enabled}
      <div class="lines" class:MCTS={!aiMode && isMCTS}>
        {#if engineStore.engineError}
          <div class="error-msg">
            {engineStore.engineError}
          </div>
        {:else if !gameStore.canAnalyse}
          <div class="illegal-msg">The engine can't analyse an illegal position.</div>
        {:else if !aiMode}
          {#each Array(engineStore.engineMultiPv) as _, i (i)}
            {@const line = analysis?.lines[i]}

            <div class="line" class:dummy-line={!line}>
              {#if line}
                <div class="eval" class:white-adv={isWhiteAdv(gameStore.fen, i)}>
                  {formatScore(line)}
                </div>

                <div class="depth-info">
                  d: {line.depth}
                </div>

                {#if engineStore.isMCTS && analysis.totalNodes > 0}
                  <div class="nodes-info">
                    {((line.nodes / analysis.totalNodes) * 100).toFixed(1)}% {formatNodes(line.nodes)}
                  </div>
                {/if}

                <div class="moves">
                  {line.pvSan}
                </div>
              {:else if gameStore.isCheckmate && i === 0}
                <div class="eval">&nbsp;</div>
                <div class="moves checkmate-msg" class:white-adv={isWhiteAdv(gameStore.fen, i)}>
                  {turn === 'b' ? 'White ' : 'Black '}Checkmates
                </div>
              {:else}
                {@const loadingText = engineStore.loadingPromise && i === 0 ? 'Starting...' : ` `}
                <div class="eval">&nbsp;</div>
                <div class="moves">{loadingText}</div>
              {/if}
            </div>
          {/each}
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if isBuildingTree}
  <div class="building-overlay">
    <div class="spinner"></div>
    <div class="building-text">Calculating Tree...</div>
    <button class="stop-btn" onclick={() => gameStore.cancelTreeBuild()}>Stop Search</button>
  </div>
{:else if gameStore.isAnalysingLine}
  <div class="building-overlay">
    <div class="spinner"></div>
    <div class="building-text">Analysing PGN...</div>
    <button class="stop-btn" onclick={() => gameStore.stopAnalyseLine()}>Stop</button>
  </div>
{/if}

<AdaptiveTreeModal
  isOpen={showAdaptiveModal}
  currentTurn={gameStore.turn}
  engines={engineStore.localEngines}
  onClose={() => (showAdaptiveModal = false)}
  onRun={executeAdaptiveTree}
/>

<style lang="scss">
  button {
    all: unset;
    font-size: 1.8em;
    cursor: pointer;
  }
  .engine-container {
    background: var(--surface-primary, #222);
    color: var(--text-primary, #fff);
    padding: 0.2rem;
    font-family: monospace;
    box-shadow:
      inset 0px 1px 1px rgba(0, 0, 0, 0.6),
      inset 0px -1px 1px rgba(0, 0, 0, 0.6);
    border-bottom: 1px solid #000;
  }

  .controls {
    @include justify-space-between;
    gap: 0.2rem;
    margin: 0.2rem;
    font-size: 0.9em;
  }

  .MCTS {
    height: 10rem; /* Fits ~5 lines before scrolling */
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-width: thin;
    scrollbar-color: #555 transparent;

    &::-webkit-scrollbar {
      width: 4px;
    }
    &::-webkit-scrollbar-thumb {
      background: #555;
      border-radius: 4px;
    }
  }

  .line {
    font-size: 0.8em;
    display: flex;
    gap: 0.4rem;
    padding: 0.2rem 0;
    border-bottom: 1px solid #333;
    min-height: 1.5em; /* Ensure height when empty */
  }

  .eval {
    white-space: nowrap;
    width: auto;
    font-weight: bold;
    text-align: right;
    color: var(--black-adv); /* Black advantage color */
  }

  .eval.white-adv {
    color: var(--white-adv); /* White advantage color */
  }

  .moves {
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;

    &.checkmate-msg {
      font-weight: bold;
      color: var(--black-adv); /* Default to Red (Black Wins) */

      &.white-adv {
        color: var(--white-adv); /* Green (White Wins) */
      }
    }
  }

  .depth-info {
    white-space: nowrap;
    width: auto;
    color: #888;
    font-weight: 500;
    text-align: right;
  }

  .nodes-info {
    width: auto;
    white-space: nowrap;
    color: #888;
    font-weight: 500;
    text-align: right;
  }

  .engine-info {
    font-size: 0.8em;
    color: var(--text-muted, #888);
    padding-left: 0.4rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .illegal-msg {
    padding: 0.5rem;
    text-align: center;
    white-space: normal;
  }

  .error-msg {
    color: var(--black-adv);
    font-weight: bold;
    padding: 0.5rem;
    text-align: center;
    white-space: normal; /* Override nowrap */
    word-break: break-word; /* Prevent long file paths from breaking layout */
    border-bottom: 1px solid #333;
    line-height: 1.4;
  }

  .building-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.7);
    z-index: 999999;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    color: #fff;
    gap: 1rem;
    font-family: sans-serif;
  }

  .building-text {
    font-size: 1.1rem;
    font-weight: 500;
  }

  .spinner {
    width: 48px;
    height: 48px;
    border: 5px solid rgba(255, 255, 255, 0.2);
    border-top-color: #2196f3; /* Your existing blue theme color */
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  .stop-btn {
    margin-top: 1.5rem;
    padding: 0.6rem 1.5rem;
    background: #d32f2f;
    color: white;
    font-size: 0.95rem;
    font-weight: 600;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.3);
    transition:
      background 0.2s,
      transform 0.1s;

    &:hover {
      background: #b71c1c;
    }

    &:active {
      transform: translateY(2px);
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
    }
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
