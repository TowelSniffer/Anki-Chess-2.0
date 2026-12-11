<script lang="ts">
  import type { Color } from 'chess.js';
  import CustomInputs from './CustomInputs.svelte'; // Adjust path if needed
  import { userConfig } from '$stores/userConfig.svelte';
  import { SAME_AS_ACTIVE_ENGINE } from '$stores/engineStore.svelte';
  import { batchEngineOptions } from '$utils/configs/menu';

  let {
    isOpen = false,
    currentTurn,
    engines = [],
    onClose,
    onRun,
  }: {
    isOpen: boolean;
    currentTurn: Color;
    /** Installed addon engines, for the engine choice */
    engines?: any[];
    onClose: () => void;
    onRun: (params: {
      maxDepth: number;
      moveTime: number;
      cpMargin: number;
      heroOnly: boolean;
      heroColor: Color;
      engineIndex: number;
    }) => void;
  } = $props();

  // --- Form State ---
  let maxDepth = $state(3);
  // Engine and move time start from the batch defaults (Engine menu) each time the dialog
  // opens; changing them here applies to this run only
  let moveTime = $state(500);
  let engineIndex = $state(SAME_AS_ACTIVE_ENGINE);
  $effect(() => {
    if (!isOpen) return;
    moveTime = Math.round((Number(userConfig.opts.batchMoveTime) || 0.5) * 1000);
    engineIndex = userConfig.opts.batchEngineIndex ?? SAME_AS_ACTIVE_ENGINE;
  });
  let cpMargin = $state(30);
  let heroOnly = $state(true);
  // Starts as the side to move each time the dialog opens
  let heroColorSelection = $state<Color>('w');
  $effect(() => {
    if (isOpen) heroColorSelection = currentTurn;
  });

  function handleRun() {
    onRun({
      maxDepth,
      moveTime,
      cpMargin,
      heroOnly,
      heroColor: heroColorSelection,
      engineIndex,
    });
    onClose();
  }
</script>

{#if isOpen}
  <div class="modal-backdrop tappable" onclick={onClose} role="presentation">
    <!-- svelte-ignore a11y_click_events_have_key_events (only stops clicks reaching the backdrop) -->
    <div
      class="modal-surface tappable"
      onclick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Build Tree"
      tabindex="-1"
    >
      <div class="modal-header">
        <h3>Build Tree</h3>
      </div>

      <div class="modal-body">
        {#if engines.length > 0}
          <CustomInputs
            type="select"
            label="Engine"
            value={engineIndex}
            onChange={(val) => (engineIndex = val)}
            options={batchEngineOptions(engines)}
          />
        {/if}
        <CustomInputs
          type="number"
          label="Max Depth"
          min={1}
          max={10}
          step={1}
          width={'100%'}
          value={maxDepth}
          onChange={(val) => (maxDepth = val)}
        />

        <CustomInputs
          type="number"
          label="Move Time (ms)"
          min={10}
          max={5000}
          step={50}
          value={moveTime}
          onChange={(val) => (moveTime = val)}
        />

        <CustomInputs
          type="number"
          label="CP Cutoff"
          min={0}
          max={1000}
          step={10}
          value={cpMargin}
          onChange={(val) => (cpMargin = val)}
        />

        <CustomInputs
          type="toggle"
          label="Asymmetric Branching"
          value={heroOnly}
          onChange={(val) => (heroOnly = val)}
        />

        {#if heroOnly}
          <CustomInputs
            type="select"
            label="Branch Color"
            value={heroColorSelection}
            onChange={(val) => (heroColorSelection = val)}
            options={[
              { label: 'White', value: 'w' },
              { label: 'Black', value: 'b' },
            ]}
          />
        {/if}
      </div>

      <div class="modal-actions">
        <button class="btn-cancel" onclick={onClose}>Cancel</button>
        <button class="btn-run" onclick={handleRun}>Run Search</button>
      </div>
    </div>
  </div>
{/if}

<style lang="scss">
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.6);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 99999;
  }

  .modal-surface {
    background: var(--surface-primary, #222);
    color: var(--text-primary, #fff);
    border: 1px solid var(--border-thin, #444);
    border-radius: 8px;
    width: 320px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal-header {
    padding: 1rem;
    background: var(--surface-hover, #333);
    border-bottom: 1px solid var(--border-thin, #444);
    h3 {
      margin: 0;
      font-size: 1.1rem;
      font-weight: 600;
    }
  }

  .modal-body {
    padding: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;

    :global(.control-item) {
      justify-content: space-between;
    }

    :global(.label) {
      flex: 1;
    }
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    padding: 1rem;
    background: var(--surface-hover, #333);
    border-top: 1px solid var(--border-thin, #444);

    button {
      padding: 0.5rem 1rem;
      border-radius: 4px;
      font-weight: 600;
      cursor: pointer;
      border: none;
      transition: background 0.2s;
    }

    .btn-cancel {
      background: transparent;
      color: var(--text-primary, #fff);
      &:hover {
        background: rgba(255, 255, 255, 0.1);
      }
    }

    .btn-run {
      background: #2196f3;
      color: #fff;
      &:hover {
        background: #1976d2;
      }
    }
  }
</style>
