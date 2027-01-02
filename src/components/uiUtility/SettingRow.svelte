<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    label,
    desc = undefined,
    seperator = false,
    children,
  }: {
    label: string;
    desc?: string;
    seperator?: boolean;
    children: Snippet;
  } = $props();
</script>

<div class="setting-row" class:seperator={seperator}>
  <div class="setting-info">
    <span class="setting-label">{label}</span>
    {#if desc}
      <span class="setting-desc">{desc}</span>
    {/if}
  </div>
  <div class="setting-control">
    {@render children()}
  </div>
</div>

<style lang="scss">
  .setting-row {
    @include justify-space-between;
    gap: 2rem; /* Creates a strict, unbreachable wall between left and right */
    padding: 1.2rem 0;

    &.seperator {
      border-bottom: 1px solid var(--surface-hover);
    }

    &:last-child {
      border-bottom: none;
    }

    @include setting-row-parts;

    .setting-info {
      flex: 1; /* Takes up exactly whatever space is left over */
      min-width: 0; /* CRITICAL: Allows long text to wrap instead of blowing out the column */
    }

    .setting-control {
      flex-shrink: 0; /* CRITICAL: Forbids the left text from squishing your inputs */
    }
  }
</style>
