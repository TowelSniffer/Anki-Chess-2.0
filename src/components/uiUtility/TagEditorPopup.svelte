<script lang="ts">
  import { getContext } from 'svelte';
  import type { GameStore } from '$stores/gameStore.svelte';

  let { onClose }: { onClose: () => void } = $props();
  const gameStore = getContext<GameStore>('GAME_STORE');

  const standardKeys = ['Event', 'Site', 'Date', 'Round', 'White', 'Black'];

  const blocklist = ['messages', 'Result', 'EngineCard'];

  // Initialize with standard keys, pulling existing values from the store
  let formTags = $state<Record<string, string>>({});
  let newTagKey = $state('');

  $effect(() => {
    const current = gameStore.rootGame?.tags || {};
    const init: Record<string, string> = {};

    // Combine standard keys + any custom ones found in the parsed PGN
    const allKeys = Array.from(
      new Set([
        ...standardKeys,
        ...Object.keys(current).filter((key) => !key.startsWith('_') && !blocklist.includes(key)),
      ])
    );

    allKeys.forEach((key) => {
      const val = current[key];
      // Handle the Date object anomaly
      init[key] = typeof val === 'object' ? val?.value || '' : val || '';
    });

    formTags = init;
  });

  function save() {
    if (!gameStore.rootGame) return;
    if (!gameStore.rootGame?.tags) gameStore.rootGame.tags = {};

    for (const [key, val] of Object.entries(formTags)) {
      const safeVal = String(val || '').trim();
      if (safeVal) {
        // Keep the Date object structure intact for the rest of your app
        if (key === 'Date' && typeof gameStore.rootGame.tags?.Date === 'object') {
          gameStore.rootGame.tags.Date.value = safeVal;
        } else {
          gameStore.rootGame.tags[key] = safeVal;
        }
      } else {
        delete gameStore.rootGame.tags[key];
      }
    }

    // Force Svelte reactivity update
    gameStore.rootGame.tags = { ...gameStore.rootGame?.tags };
    onClose();
  }
  function addNewTag() {
    const key = newTagKey.trim();
    if (key && !key.startsWith('_') && !(key in formTags) && !blocklist.includes(key)) {
      formTags[key] = '';
      newTagKey = '';
    }
  }
</script>

<div class="modal-backdrop tappable" onclick={onClose} role="presentation">
  <div class="modal-content" onclick={(e) => e.stopPropagation()} role="presentation">
    <h3>Edit Game Tags</h3>

    <div class="tag-grid">
      {#each Object.keys(formTags) as key}
        <label for="tag-{key}">{key}</label>
        <input id="tag-{key}" type="text" bind:value={formTags[key]} />
      {/each}
    </div>
    <div class="add-tag-row">
      <input type="text" placeholder="New Tag Name" bind:value={newTagKey} />
      <button class="btn-add" onclick={addNewTag}>Add</button>
    </div>

    <div class="actions">
      <button class="btn-cancel" onclick={onClose}>Cancel</button>
      <button class="btn-save" onclick={save}>Save</button>
    </div>
  </div>
</div>

<style lang="scss">
  .modal-backdrop {
    position: fixed;
    top: 0; left: 0; width: 100vw; height: 100vh;
    background: rgba(0, 0, 0, 0.5);
    z-index: 10000;
    @include flex-center;
  }

  .modal-content {
    background: var(--surface-primary);
    padding: 1.5rem;
    border-radius: 8px;
    width: 90%;
    max-width: 400px;
    border: 1px solid var(--surface-hover);

    h3 { margin-top: 0; }
  }

  .tag-grid {
    display: grid;
    grid-template-columns: 80px 1fr;
    gap: 0.5rem;
    align-items: center;
    margin-bottom: 1rem;
    max-height: 50vh;
    overflow-y: auto;
    padding-right: 0.4rem;

    label { font-size: 0.9em; font-weight: bold; }
    input {
      padding: 0.4rem;
      border: 1px solid var(--surface-hover);
      background: var(--surface-secondary);
      color: var(--text-primary);
      border-radius: 4px;
    }
  }

  .add-tag-row {
    display: flex;
    gap: 0.5rem;
    margin-bottom: 1.5rem;
    padding-top: 1rem;
    border-top: 1px solid var(--surface-hover);

    input {
      flex: 1;
      padding: 0.4rem;
      border: 1px solid var(--surface-hover);
      background: var(--surface-secondary);
      color: var(--text-primary);
      border-radius: 4px;
    }

    .btn-add {
      padding: 0.4rem 0.8rem;
      cursor: pointer;
      border: none;
      border-radius: 4px;
      font-weight: bold;
      background: var(--surface-hover);
      color: var(--text-primary);
    }
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;

    button {
      padding: 0.5rem 1rem;
      cursor: pointer;
      border: none;
      border-radius: 4px;
      font-weight: bold;
    }
    .btn-cancel { background: var(--surface-hover); color: var(--text-primary); }
    .btn-save { background: var(--status-pass); color: #fff; }
  }
</style>
