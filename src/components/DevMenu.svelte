<script lang="ts">
  import IconMenu from '~icons/material-symbols/menu';
  import Dropdown from './uiUtility/Dropdown.svelte';
  import { getContext } from 'svelte';
  import { getDevMenuData } from '$utils/configs/menu';
  import type { GameStore } from '$stores/gameStore.svelte';

  const gameStore = getContext<GameStore>('GAME_STORE');
  const isDevMenu = import.meta.env.DEV;

  const menuData = $derived(
    getDevMenuData(isDevMenu ? gameStore : undefined)
  );
</script>

<div id="global-settings">
  <Dropdown icon={IconMenu} items={menuData} position="bottom-left" variant="ghost" />
</div>

<style lang="scss">
  #global-settings {
    position: absolute;
    top: calc($board-border-width + $player-bar);
    left: $board-border-width;
    margin: 3px;
    z-index: 100;
    pointer-events: auto; /* Ensures clicks register on the button */
  }
</style>
