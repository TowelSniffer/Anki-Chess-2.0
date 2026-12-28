<script lang="ts">
  import IconQueen from '~icons/material-symbols/chess-queen';
  import IconRook from '~icons/material-symbols/chess-rook';
  import IconBishop from '~icons/material-symbols/chess-bishop-2'; // the other one looks like the pawn
  import IconKnight from '~icons/material-symbols/chess-knight';
  import IconPawn from '~icons/material-symbols/chess-pawn';
  import IconClock from '~icons/material-symbols/timer-outline';
  import IconEngine from '~icons/material-symbols/developer-board-sharp'; // as on the engine button
  import IconSaved from '~icons/material-symbols/description-outline';

  import type { GameStore } from '$stores/gameStore.svelte';
  import type { TimerStore } from '$stores/timerStore.svelte';
  import type { EngineStore } from '$stores/engineStore.svelte';
  import type { MaterialRole } from '$features/chessJs/material';
  import { getContext } from 'svelte';
  import { materialDiff } from '$features/chessJs/material';
  import { playerInfo } from '$features/pgn/players';
  import { readEval } from '$features/pgn/evalText';

  // The side of the board this bar is on: it shows the player of the colour there
  let { position }: { position: 'top' | 'bottom' } = $props();

  const gameStore = getContext<GameStore>('GAME_STORE');
  const timerStore = getContext<TimerStore>('TIMER_STORE');
  const engineStore = getContext<EngineStore>('ENGINE_STORE');

  const ICONS = { q: IconQueen, r: IconRook, b: IconBishop, n: IconKnight, p: IconPawn };

  const color = $derived.by(() => {
    const bottom = gameStore.orientation === 'white' ? 'w' : 'b';
    if (position === 'bottom') return bottom;
    return bottom === 'w' ? 'b' : 'w';
  });

  // Timed puzzles: the clock sits in the bar of the side the user plays. It counts down while
  // the puzzle is played, then stays at the time that was left when it ended (0.00 if time ran
  // out), on the front and on the back side.
  const finished = $derived(gameStore.finishedClock);
  const showClock = $derived(
    (timerStore.visible || finished !== null) && color === gameStore.playerColor[0],
  );
  const remaining = $derived(Math.max(0, finished ?? timerStore.remainingTime));
  // Red for the last fifth of the time the puzzle started with (the Timer setting)
  const isLow = $derived(remaining <= gameStore.getUserConfig.timer * 0.2);

  /** 1:05 above ten seconds; 9.43 below, so the last seconds are easy to follow */
  function formatClock(ms: number): string {
    if (ms < 10_000) return (Math.floor(ms / 10) / 100).toFixed(2);
    const total = Math.ceil(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  // The evaluation of the position, in the top bar of the viewer: the engine's when it has one,
  // otherwise the one saved in the PGN
  const showEval = $derived(position === 'top' && gameStore.boardMode === 'Viewer');
  const engineEval = $derived(showEval ? readEval(engineStore.getCachedEval(gameStore.fen)) : null);
  const pgnEval = $derived.by(() => {
    if (!showEval) return null;
    const diag = gameStore.currentMove
      ? gameStore.currentMove.commentDiag
      : gameStore.rootGame?.gameComment;
    return readEval(diag?.eval);
  });
  const evaluation = $derived(engineEval ?? pgnEval);
  // Holds the place while the engine starts on a new position, so the bar doesn't jump
  const evalPending = $derived(
    showEval &&
      !evaluation &&
      engineStore.enabled &&
      !engineStore.paused &&
      gameStore.canAnalyse &&
      !gameStore.isGameOver,
  );

  const player = $derived(
    playerInfo(gameStore.rootGame?.tags as Record<string, unknown> | undefined, color),
  );

  // The result would give the puzzle away: only on the back, or once solved
  const showResult = $derived(gameStore.boardMode === 'Viewer' || gameStore.isPuzzleComplete);

  const material = $derived(materialDiff(gameStore.fen)[color]);

  // Pieces of the same kind drawn overlapping, as on Lichess
  const groups = $derived.by(() => {
    const result: { role: MaterialRole; count: number }[] = [];
    for (const role of material.pieces) {
      const last = result[result.length - 1];
      if (last?.role === role) last.count++;
      else result.push({ role, count: 1 });
    }
    return result;
  });
</script>

<div class="player-bar {position}" data-color={color}>
  {#if showResult && player.result}
    <span class="result" class:win={player.result === '1'} class:loss={player.result === '0'}>
      {player.result}
    </span>
  {/if}
  {#if player.title}
    <span class="title">{player.title}</span>
  {/if}
  <span class="name" title={player.name}>{player.name}</span>
  {#if player.elo}
    <span class="elo">{player.elo}</span>
  {/if}

  <span class="material">
    {#each groups as { role, count } (role)}
      {@const Icon = ICONS[role]}
      <span class="group">
        {#each Array(count) as _, i (i)}
          <span class="piece" data-role={role}><Icon /></span>
        {/each}
      </span>
    {/each}
    {#if material.score > 0}
      <span class="score">+{material.score}</span>
    {/if}
  </span>

  {#if evaluation || evalPending}
    <span
      class="eval"
      class:white-adv={evaluation?.side === 'w'}
      class:black-adv={evaluation?.side === 'b'}
      title={engineEval
        ? `Evaluation by ${engineStore.getEngineName}`
        : evaluation
          ? 'Evaluation saved in the PGN'
          : 'Evaluating...'}
    >
      {#if pgnEval && !engineEval}<IconSaved />{:else}<IconEngine />{/if}
      <span class="eval-text">{evaluation?.text ?? '…'}</span>
    </span>
  {/if}

  {#if showClock}
    <span
      class="clock"
      class:low={isLow}
      class:out={remaining === 0}
      class:stopped={finished !== null}
      title={finished !== null ? 'Time left when the puzzle ended' : 'Time left for this puzzle'}
    >
      <IconClock />
      <span class="clock-time">{formatClock(remaining)}</span>
    </span>
  {/if}
</div>

<style lang="scss">
  .player-bar {
    @include unselectable;
    display: flex;
    align-items: center;
    gap: 0.5em;
    width: var(--board-size);
    height: $player-bar;
    padding: 0 0.7em;
    box-sizing: border-box;
    overflow: hidden;
    white-space: nowrap;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif;
    font-size: clamp(11px, calc($player-bar * 0.5), 14px);
    line-height: 1;
    background: var(--surface-secondary);
    color: var(--text-muted);
    box-shadow: var(--shadow-main);

    &.top {
      border-radius: var(--border-radius-global) var(--border-radius-global) 0 0;
    }
    &.bottom {
      border-radius: 0 0 var(--border-radius-global) var(--border-radius-global);
    }
  }

  .result {
    font-weight: bold;

    &.win {
      color: var(--status-pass);
    }
    &.loss {
      color: var(--status-fail);
    }
  }

  .title {
    font-weight: bold;
    color: #bf811d; /* the title colour Lichess uses */
  }

  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 600;
    color: var(--text-primary);
    opacity: 0.85;
  }

  .elo {
    flex-shrink: 0;
  }

  .material {
    display: flex;
    align-items: center;
    gap: 0.25em;
    flex-shrink: 0;
    margin-left: auto;

    .group {
      display: flex;
    }

    .piece {
      display: flex;
      font-size: 1.3em;

      & + .piece {
        margin-left: -0.5em;
      }
    }

    .score {
      margin-left: 0.15em;
    }
  }

  .eval {
    display: flex;
    align-items: center;
    gap: 0.3em;
    flex-shrink: 0;
    margin-right: -0.3em;
    padding: 0.15em 0.45em;
    box-sizing: border-box;
    border-radius: var(--border-radius-global);
    background: var(--surface-primary);
    color: var(--text-primary);
    font-weight: 600;
    font-variant-numeric: tabular-nums;

    :global(svg) {
      font-size: 1.15em;
    }

    .eval-text {
      min-width: 2.6em; /* the usual scores keep the same width */
      text-align: center;
    }

    &.white-adv {
      color: var(--white-adv);
    }
    &.black-adv {
      color: var(--black-adv);
    }
  }

  .clock {
    display: flex;
    align-items: center;
    gap: 0.25em;
    flex-shrink: 0;
    margin-right: -0.3em;
    padding: 0.15em 0.45em;
    border-radius: var(--border-radius-global);
    background: var(--surface-primary);
    color: var(--text-primary);
    font-weight: 600;
    /* digits keep their width, so the clock doesn't shuffle as it counts down */
    font-variant-numeric: tabular-nums;

    :global(svg) {
      font-size: 1.15em;
    }

    &.low {
      color: var(--status-fail);
    }

    &.out {
      background: var(--status-fail);
      color: var(--surface-primary);
    }
  }
</style>
