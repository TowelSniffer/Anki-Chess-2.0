<script lang="ts">
  import { nags, type NagKey, blunderNags } from '$features/pgn/nags';
  import type { PgnPath } from '$Types/ChessStructs';
  import { clickOutside } from '$utils/toolkit/clickOutside';
  import IconClose from '~icons/material-symbols/close';

  interface Props {
    path: PgnPath;
    currentNags: string[];
    onSave: (path: PgnPath, selectedNags: string[]) => void;
    onClose: () => void;
  }

  let { path, currentNags, onSave, onClose }: Props = $props();

  // Reactive state tracking local toggle changes (seeded once: the popup is created per edit)
  // svelte-ignore state_referenced_locally
  let selected = $state<Set<string>>(new Set(currentNags));
  let activeTab = $state<'quality' | 'eval' | 'positional' | 'tactical'>('quality');

  // Explicit breakdown of standard standard NAG blocks (excluding custom keys > $1000)
  const TABS = {
    quality: {
      label: 'Move Quality',
      keys: Array.from({ length: 9 }, (_, i) => `$${i + 1}` as NagKey), // $1 - $9
    },
    eval: {
      label: 'Evaluation',
      keys: Array.from({ length: 12 }, (_, i) => `$${i + 10}` as NagKey), // $10 - $21
    },
    positional: {
      label: 'Positional',
      keys: [
        ...Array.from({ length: 6 }, (_, i) => `$${i + 24}` as NagKey), // Space ($24 - $29)
        ...Array.from({ length: 8 }, (_, i) => `$${i + 30}` as NagKey), // Development & Initiative ($30 - $37)
        ...Array.from({ length: 6 }, (_, i) => `$${i + 48}` as NagKey), // Center Control ($48 - $53)
      ],
    },
    tactical: {
      label: 'Strategy & Clock',
      keys: [
        ...Array.from({ length: 12 }, (_, i) => `$${i + 66}` as NagKey), // King Safety & Structure ($66 - $77)
        ...Array.from({ length: 24 }, (_, i) => `$${i + 106}` as NagKey), // Phase performance ($106 - $129)
        ...Array.from({ length: 4 }, (_, i) => `$${i + 136}` as NagKey), // Time Pressure ($136 - $139)
      ],
    },
  };

  function toggleNag(key: string) {
    const next = new Set(selected);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    selected = next;
  }

  function handleSave() {
    onSave(path, Array.from(selected));
    onClose();
  }

</script>

<div class="popup-overlay">
  <div class="popup-content" use:clickOutside={onClose}>
    <header class="popup-header">
      <h2>Edit Move Annotations</h2>
      <button class="close-btn" onclick={onClose} aria-label="Close dialog"><IconClose /></button>
    </header>

    <!-- Tabs Menu -->
    <div class="tabs-nav" role="tablist">
      {#each Object.entries(TABS) as [tabId, tabData]}
        <button
          class="tab-btn"
          class:active={activeTab === tabId}
          role="tab"
          aria-selected={activeTab === tabId}
          onclick={() => activeTab = tabId as any}
        >
          {tabData.label}
        </button>
      {/each}
    </div>

    <!-- Grid Window Content -->
    <main class="grid-content">
      {#each TABS[activeTab].keys as key}
        {#if nags[key]}
          {@const [title, symbol, img] = nags[key]}
          <button
            class="nag-card"
            class:selected={selected.has(key)}
            class:nag-fail={blunderNags.includes(key)}
            onclick={() => toggleNag(key)}
            title={title}
          >
            {#if img}
              <img src={img} alt={title} class="nag-img" />
            {:else}
              <span class="nag-symbol">{symbol}</span>
            {/if}
            <span class="nag-label">{title}</span>
          </button>
        {/if}
      {/each}
    </main>

    <footer class="popup-actions">
      <button
        class="action-btn danger clear-btn"
        onclick={() => selected = new Set()}
        disabled={selected.size === 0}
      >
        Clear All
      </button>
      <button class="action-btn cancel" onclick={onClose}>Cancel</button>
      <button class="action-btn save" onclick={handleSave}>Apply Changes</button>
    </footer>
  </div>
</div>

<style lang="scss">
  .popup-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100dvh;
    background: rgba(0, 0, 0, 0.6);
    @include flex-center;
    z-index: 10000;
  }

  .popup-content {
    background: var(--surface-primary);
    color: var(--text-primary);
    border: 1px solid var(--surface-secondary);
    border-radius: var(--border-radius-global);
    width: 500px;
    max-width: 95%;
    max-height: min(85dvh, 700px);
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-strong);
    overflow: hidden;
  }

  .popup-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.7rem;
    border-bottom: var(--border-thin);

    h2 {
      margin: 0;
      font-size: 1.1rem;
    }

    .close-btn {
      all: unset; /* Strips default anki styling */
      background: none;
      border: none;
      cursor: pointer;
      color: var(--text-muted);
      @include flex-center;
      &:hover { color: var(--text-primary); }
    }
  }

  .tabs-nav {
    display: flex;
    background: var(--surface-hover);
    border-bottom: var(--border-thin);
    padding: 0 0.5rem;
    gap: 0.25rem;

    .tab-btn {
      all: unset; /* Strips default anki styling */
      background: none;
      border: none;
      padding: 0.6rem 1rem;
      font-size: 0.85rem;
      cursor: pointer;
      color: var(--text-muted);
      border-bottom: 2px solid transparent;

      &:hover { color: var(--text-primary); }
      &.active {
        color: var(--text-primary);
        border-bottom-color: var(--surface-interactive-hover, #2196f3);
        font-weight: 600;
      }
    }
  }

  .grid-content {
    padding: 1rem;
    overflow-y: auto;
    flex: 1;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    gap: 0.5rem;

    .nag-card {
      all: unset; /* Strips default anki styling */
      background: var(--surface-primary);
      border: 1px solid var(--text-primary);
      border-radius: 4px;
      padding: 0.5rem;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0.35rem;
      cursor: pointer;
      text-align: center;
      transition: background 0.15s, border-color 0.15s;

      &:hover {
        background: var(--surface-hover);
      }

      &.selected {
        background: var(--surface-hover, rgba(33, 150, 243, 0.15));
        border-color: var(--surface-interactive, #2196f3);

        .nag-symbol, .nag-label {
          font-weight: 700;
        }
      }

      &.nag-fail {
        .nag-symbol {
          color: var(--status-fail);
        }

        &.selected {
          border-color: var(--status-fail);
          background: color-mix(in srgb, var(--status-fail) 15%, transparent);
        }
      }

      .nag-img {
        width: 24px;
        height: 24px;
        object-fit: contain;
      }

      .nag-symbol {
        font-size: 1.2rem;
        color: var(--text-primary);
        height: 24px;
        @include flex-center;
      }

      .nag-label {
        font-size: 0.75rem;
        color: var(--text-muted);
        line-height: 1.1;
      }
    }
  }

  .popup-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    padding: 1rem;
    border-top: var(--border-thin);
    background: var(--surface-hover);

    .action-btn {
      @include icon-btn(auto);
      padding: 0.5rem 1.25rem;
      font-size: 0.85rem;
      height: auto;

      &.clear-btn {
        margin-right: auto; /* Pushes Cancel and Save to the right */
        background: transparent;
        color: var(--status-fail, #d32f2f);
        border: 1px solid var(--status-fail, #d32f2f);

        &:hover:not(:disabled) {
          background: var(--status-fail, #d32f2f);
          color: white;
        }

        &:disabled {
          opacity: 0.5;
          cursor: not-allowed;
          border-color: var(--text-muted);
          color: var(--text-muted);
        }
      }

      &.cancel {
        background: transparent;
        color: var(--text-muted);
        border: 1px solid transparent;
        &:hover { background: var(--surface-primary); }
      }
      &.save {
        background: var(--surface-interactive, #2196f3);
        color: white;
        &:hover { opacity: 0.9; }
      }
    }
  }
</style>
