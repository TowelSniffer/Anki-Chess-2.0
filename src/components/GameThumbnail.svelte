<script lang="ts">
  import { onMount } from 'svelte';
  import { Chessground } from '@lichess-org/chessground';
  import type { Key } from '@lichess-org/chessground/types';
  import '@lichess-org/chessground/assets/chessground.base.css';
  import '$scss/_components/_chessground.scss';

  import { spriteSheetImages } from '$utils/toolkit/importAssets';

  let { fen, lastMove }: { fen: string, lastMove: string[] } = $props();
  let boardContainer: HTMLElement;

  const currentSprite = spriteSheetImages['merida'];

  onMount(() => {
    Chessground(boardContainer, {
      fen: fen,
      viewOnly: true,
      coordinates: false,
      lastMove: lastMove as Key[],
    });
  });
</script>

<div style:--theme-sprite="url('{currentSprite}')">
<div bind:this={boardContainer} class="cg-thumbnail"></div>
</div>

<style>
  .cg-thumbnail {
    width: 80px;
    height: 80px;
    flex-shrink: 0;
    pointer-events: none; /* Prevents cursor changes or drag attempts */
  }
</style>
