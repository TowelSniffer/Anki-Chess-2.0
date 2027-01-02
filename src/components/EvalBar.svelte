<!-- The evaluation around the board, sliding from one score to the next -->
<script lang="ts">
  import { Spring } from 'svelte/motion';
  import BorderBar from './BorderBar.svelte';

  let {
    whiteShare,
    isWhiteOnTop,
    slidesIn,
  }: {
    /** White's winning chance (0-100), or null while it isn't known: the bar then stays put */
    whiteShare: number | null;
    isWhiteOnTop: boolean;
    /** Whether the bar starts in the middle and slides to the first score, or appears there */
    slidesIn: boolean;
  } = $props();

  // It follows White's share, not the top side's, so turning the board round turns the bar at
  // once. Not the older spring(): after a jump it can drop the next change, leaving the bar stuck.
  // svelte-ignore state_referenced_locally
  const white = new Spring(slidesIn ? 50 : (whiteShare ?? 50), { stiffness: 0.1, damping: 0.7 });

  $effect(() => {
    if (whiteShare !== null) white.target = whiteShare;
  });
</script>

<BorderBar percent={isWhiteOnTop ? white.current : 100 - white.current} />
