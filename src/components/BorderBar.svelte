<!--
  The bar that fills the board's border from the top: the evaluation, or the clock of a timed
  puzzle. Its colours come from ChessgroundBoard.svelte.
-->
<script lang="ts">
  /** percent: how much of the border has the colour of the top side */
  let { percent }: { percent: number } = $props();
</script>

<div class="eval-bar top"></div>
<div class="eval-track">
  <div class="eval-fill" style:transform="translate3d(0, {percent - 100}%, 0)"></div>
</div>

<style lang="scss">
  .eval-bar.top {
    position: absolute;
    top: -$board-border-width;
    left: -$board-border-width;
    right: -$board-border-width;
    height: $board-border-width;
    background-color: var(--bar-top-color);
    border-radius: var(--border-radius-global) var(--border-radius-global) 0 0;
    z-index: 5;
  }

  .eval-track {
    position: absolute;
    inset: -$board-border-width; /* Over the border on every side */
    background-color: var(--bar-bottom-color);
    overflow: hidden;
    z-index: 6;
    pointer-events: none;
    border-radius: var(--border-radius-global);
  }

  .eval-fill {
    position: absolute;
    top: $board-border-width;
    left: 0;
    right: 0;
    height: calc(100% - $board-border-width);
    background-color: var(--bar-top-color);
    box-sizing: border-box;
    will-change: transform;

    /* Keeps the top border filled */
    &::before {
      content: '';
      position: absolute;
      top: -$board-border-width;
      left: 0;
      right: 0;
      height: $board-border-width;
      background-color: var(--bar-top-color);
    }

    /* The divider */
    &::after {
      content: '';
      position: absolute;
      bottom: 0;
      left: 0;
      right: 0;
      height: $board-border-width;
      background-color: var(--bar-divider-color);
      box-shadow: inset $shadow-main;
    }
  }
</style>
