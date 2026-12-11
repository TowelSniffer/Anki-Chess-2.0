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
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 2rem; /* Creates a strict, unbreachable wall between left and right */
    padding: 1.2rem 0;

    &.seperator {
      border-bottom: 1px solid var(--surface-hover);
    }

    &:last-child {
      border-bottom: none;
    }

    .setting-info {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      flex: 1; /* Takes up exactly whatever space is left over */
      min-width: 0; /* CRITICAL: Allows long text to wrap instead of blowing out the column */
      max-width: none; /* Remove the old 70% limit */
    }

    .setting-label {
      font-weight: 600;
      font-size: 1rem;
    }

    .setting-desc {
      font-size: 0.85rem;
      color: var(--text-muted);
      line-height: 1.4;
    }

    .setting-control {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      flex-shrink: 0; /* CRITICAL: Forbids the left text from squishing your inputs */
      min-width: 120px;
    }
  }
</style>
