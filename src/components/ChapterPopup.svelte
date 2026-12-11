<script lang="ts">
  import EditorSidebar from './EditorSidebar.svelte';

  let { onClose }: { onClose: () => void } = $props();

  // Render at body level so the commentBox's scroll/stacking context can't clip it
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="modal-backdrop tappable" use:portal onclick={onClose} role="presentation">
  <!-- svelte-ignore a11y_click_events_have_key_events (only stops clicks reaching the backdrop; Escape is handled on window) -->
  <div
    class="chapter-popup"
    onclick={(e) => e.stopPropagation()}
    role="dialog"
    aria-modal="true"
    aria-label="Chapters"
    tabindex="-1"
  >
    <EditorSidebar variant="popup" onSelect={onClose} {onClose} />
  </div>
</div>

<style lang="scss">
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    z-index: 10000;
    @include flex-center;
  }

  .chapter-popup {
    display: flex;
    max-width: 92vw;
    outline: none;
  }
</style>
