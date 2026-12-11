<script module lang="ts">
  import type { Component, Snippet } from 'svelte';
  import type { MenuItem } from './Dropdown.svelte';

  export type SettingsSection = {
    id: string;
    label: string;
    icon?: Component | string;
    // For standard toggles, numbers, and selects
    items?: MenuItem[];
    // For raw markdown/HTML strings
    htmlContent?: string;
    mdContent?: string;
    // For complex Svelte components (like Demo Boards)
    customSnippet?: Snippet;
  };
</script>

<script lang="ts">
  import { marked } from 'marked';
  import { clickOutside } from '$utils/toolkit/clickOutside';
  import IconArrowRight from '~icons/material-symbols/keyboard-arrow-right';
  import IconClose from '~icons/material-symbols/close';

  type Props = {
    isOpen: boolean;
    title?: string;
    sections: SettingsSection[];
    onClose: () => void;
    isStandalone?: boolean;
  };

  let { isOpen, title = 'Info', sections, onClose, isStandalone = false }: Props = $props();

  const getSections = () => sections;
  let activeTabId = $state(getSections()[0]?.id);
  let isPortrait = $state(false);
  let isSidebarCollapsed = $state(false);
  let touchStartX = $state(0);
  let activeSection = $derived(sections.find((s) => s.id === activeTabId) || sections[0]);

  // Track Orientation
  $effect(() => {
    const mql = window.matchMedia('(orientation: portrait)');
    const onChange = (e: MediaQueryListEvent | MediaQueryList) => {
      isPortrait = e.matches;
      isSidebarCollapsed = e.matches; // Auto-collapse initially in portrait
    };
    onChange(mql);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  });

  // Action to append modal to body
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        if (node.parentNode) node.parentNode.removeChild(node);
      },
    };
  }

  function handleTouchStart(e: TouchEvent) {
    touchStartX = e.changedTouches[0].screenX;
  }

  function handleTouchEnd(e: TouchEvent) {
    const touchEndX = e.changedTouches[0].screenX;
    if (!isPortrait) return;

    const swipeDistance = touchEndX - touchStartX;
    if (swipeDistance > 50) isSidebarCollapsed = false; // Swipe right to expand
    if (swipeDistance < -50) isSidebarCollapsed = true; // Swipe left to collapse
  }
</script>

{#if isOpen}
  <div class="modal-backdrop" class:standalone={isStandalone} use:portal>
    <div
      class="modal-container tappable"
      use:clickOutside={onClose}
      ontouchstart={handleTouchStart}
      ontouchend={handleTouchEnd}
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <div class="modal-header">
        <h2>{title}</h2>
        {#if !isStandalone}
          <button class="close-btn" onclick={onClose} aria-label="Close">
            <IconClose />
          </button>
        {/if}
      </div>

      <div class="modal-body">
        <nav
          class="modal-sidebar"
          class:collapsed={isPortrait && isSidebarCollapsed}
          onpointerenter={(e) => {
            if (isPortrait && e.pointerType === 'mouse') isSidebarCollapsed = false;
          }}
          onpointerleave={(e) => {
            if (isPortrait && e.pointerType === 'mouse') isSidebarCollapsed = true;
          }}
        >
          {#if isPortrait}
            <button
              class="collapse-btn"
              onclick={(e) => {
                e.stopPropagation();
                isSidebarCollapsed = !isSidebarCollapsed;
              }}
              aria-label="Toggle Sidebar"
            >
              <span class="arrow-icon" class:flipped={!isSidebarCollapsed}>
                <IconArrowRight />
              </span>
            </button>
          {/if}

          {#each sections as section}
            <button
              class="tab-btn"
              class:active={activeTabId === section.id}
              onclick={() => {
                activeTabId = section.id;
                if (isPortrait) isSidebarCollapsed = true;
              }}
              title={isPortrait && isSidebarCollapsed ? section.label : ''}
            >
              {#if typeof section.icon === 'string'}
                <span class="material-symbols-sharp">{section.icon}</span>
              {:else if section.icon}
                <section.icon />
              {/if}
              <span class="tab-label">{section.label}</span>
            </button>
          {/each}
        </nav>
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <main
          class="modal-content"
          onclick={() => {
            if (isPortrait && !isSidebarCollapsed) isSidebarCollapsed = true;
          }}
        >
          {#if activeSection}
            {#if activeSection.items}
              <div class="settings-list">
                {#each activeSection.items as item}
                  <div class="setting-row">
                    <div class="setting-info">
                      <span class="setting-label">{item.label}</span>
                      {#if item.tooltip}<span class="setting-desc">{item.tooltip}</span>{/if}
                    </div>

                    <div class="setting-control">
                      {#if item.type === 'toggle'}
                        <label class="switch">
                          <input
                            type="checkbox"
                            checked={item.checked}
                            onchange={(e) => item.onToggle?.(e.currentTarget.checked)}
                          />
                          <span class="slider round"></span>
                        </label>
                      {:else if item.type === 'number'}
                        <input
                          type="number"
                          class="number-input"
                          value={item.value}
                          onblur={(e) => item.onChange?.(parseFloat(e.currentTarget.value))}
                        />
                      {:else if item.type === 'action'}
                        <button class="action-btn" onclick={item.action}>{item.label}</button>
                      {/if}
                    </div>
                  </div>
                {/each}
              </div>
            {/if}

            {#if activeSection.htmlContent}
              <div class="html-content">
                {@html activeSection.htmlContent}
              </div>
            {/if}

            {#if activeSection.mdContent}
              <div class="html-content markdown-body">
                {@html marked.parse(activeSection.mdContent)}
              </div>
            {/if}

            {#if activeSection.customSnippet}
              <div class="custom-content">
                {@render activeSection.customSnippet()}
              </div>
            {/if}
          {/if}
        </main>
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
    justify-content: center;
    align-items: center;
    z-index: 99999;

    /* Override the layout in standalone mode */
    &.standalone {
      background: transparent;

      .modal-container {
        width: 100vw;
        height: 100vh;
        max-width: none;
        border-radius: 0;
        border: none;
        box-shadow: none;
      }
    }
  }

  .modal-container {
    background: var(--surface-primary);
    color: var(--text-primary);
    width: 90vw;
    max-width: 800px;
    height: 80vh;
    border-radius: var(--border-radius-global);
    border: var(--border-thin);
    box-shadow: var(--shadow-strong);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 1rem;
    border-bottom: 1px solid var(--surface-hover);
    background: var(--surface-secondary);

    h2 {
      margin: 0;
      font-size: 1.2rem;
    }

    .close-btn {
      all: unset;
      cursor: pointer;
      font-size: 1.5rem;
      padding: 0.2rem;
      &:hover {
        color: var(--status-fail);
      }
    }
  }

  .modal-body {
    display: flex;
    flex: 1;
    overflow: hidden;
    position: relative; /* Locks the absolute sidebar inside the modal body */
  }

  .modal-content {
    flex: 1;
    padding: 1.5rem;
    overflow-y: auto;
    margin-left: $help-sidebar-width; /* Desktop Expanded Margin */

    @media (orientation: portrait) {
      margin-left: 50px; /* Mobile Collapsed Margin */
    }
  }

  .modal-sidebar {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 10;
    width: $help-sidebar-width;
    background: var(--surface-secondary);
    border-right: 1px solid var(--surface-hover);
    padding: 0.3rem 0;
    overflow-y: auto;
    overflow-x: hidden;

    /* Only apply transition and shadow flyout effects in portrait mode */
    @media (orientation: portrait) {
      transition: width 0.2s ease-in-out;
      box-shadow: 2px 0 8px rgba(0, 0, 0, 0.3);

      &.collapsed {
        width: 50px;
        box-shadow: none;

        .tab-label {
          opacity: 0;
        }
      }
    }

    .collapse-btn {
      all: unset;
      box-sizing: border-box;
      width: $help-sidebar-width;
      padding: 0.6rem 1rem;
      display: flex;
      align-items: center;
      cursor: pointer;
      font-size: 1.5rem; /* Slightly larger for the arrow */
      color: var(--text-primary);

      &:hover {
        background: var(--surface-hover);
      }

      /* Arrow rotation logic */
      /* Arrow horizontal flip logic */
      .arrow-icon {
        display: flex;
        transition: transform 0.3s ease-in-out;

        &.flipped {
          transform: rotateY(180deg); /* Flips it horizontally! */
        }
      }
    }

    .tab-btn {
      all: unset;
      box-sizing: border-box;
      width: $help-sidebar-width;
      padding: 0.8rem 1rem; /* Better icon alignment */
      display: flex;
      align-items: center;
      gap: 0.8rem;
      cursor: pointer;
      font-size: 0.9rem;

      &:hover {
        background: var(--surface-hover);
      }
      &.active {
        background: var(--surface-primary);
        border-left: 3px solid var(--status-pass);
        font-weight: bold;
        padding-left: calc(1rem - 3px); /* Stops layout shift from border */
      }

      .tab-label {
        transition: opacity 0.2s ease-in-out;
        opacity: 1;
      }
    }
  }

  /* Setting Row Styling */
  .setting-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 1rem 0;
    border-bottom: 1px solid var(--surface-hover);

    .setting-info {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      max-width: 70%;
    }
    .setting-label {
      font-weight: bold;
    }
    .setting-desc {
      font-size: 0.8rem;
      color: var(--text-muted);
    }
  }

  .number-input {
    background: var(--surface-secondary);
    color: var(--text-primary);
    border: var(--border-thin);
    border-radius: 4px;
    padding: 0.4rem;
    width: 60px;
    text-align: center;
  }

  .action-btn {
    background: var(--surface-hover);
    color: var(--text-primary);
    border: var(--border-thin);
    padding: 0.4rem 0.8rem;
    border-radius: 4px;
    cursor: pointer;
    &:hover {
      background: var(--interactive-button-hover);
    }
  }

  /* Reuse our switch CSS from Dropdown */
  .switch {
    position: relative;
    display: inline-block;
    width: 34px;
    height: 18px;
    input {
      opacity: 0;
      width: 0;
      height: 0;
    }
  }
  .slider {
    position: absolute;
    cursor: pointer;
    inset: 0;
    background-color: #ccc;
    transition: 0.4s;
    border-radius: 34px;
    &:before {
      position: absolute;
      content: '';
      height: 12px;
      width: 12px;
      left: 3px;
      bottom: 3px;
      background-color: white;
      transition: 0.4s;
      border-radius: 50%;
    }
  }
  input:checked + .slider {
    background-color: #2196f3;
  }
  input:checked + .slider:before {
    transform: translateX(16px);
  }

  /* Markdown / HTML Content Styling */
  /* Markdown / HTML Content Styling */
  .html-content,
  .modal-content {
    line-height: 1.6;
    color: var(--text-primary);
    font-size: 0.95rem;

    /* Use :global() for elements injected via {@html} */
    :global(h1),
    :global(h2),
    :global(h3),
    :global(h4) {
      margin-top: 1.5em;
      margin-bottom: 0.5em;
      font-weight: 600;
      color: var(--text-primary);
    }

    :global(h2) {
      font-size: 1.4em;
      border-bottom: 1px solid var(--surface-hover);
      padding-bottom: 0.3em;
    }

    :global(h3) {
      font-size: 1.15em;
      color: var(--text-primary);
    }

    /* Paragraphs and Lists */
    :global(p) {
      margin-top: 0;
      margin-bottom: 1em;
    }

    :global(ul),
    :global(ol) {
      margin-top: 0;
      margin-bottom: 1em;
      padding-left: 1.5em;
    }

    :global(li) {
      margin-bottom: 0.4em;
    }

    /* Links */
    :global(a) {
      color: var(--status-pass); /* Matches your existing green status variable */
      text-decoration: none;
      font-weight: 500;

      &:hover {
        text-decoration: underline;
      }
    }

    /* Blockquotes */
    :global(blockquote) {
      margin: 1em 0;
      padding: 0.8em 1.2em;
      border-left: 4px solid var(--status-pass);
      background: var(--surface-secondary);
      border-radius: 0 4px 4px 0;
      color: var(--text-primary);
      font-style: italic;

      :global(p:last-child) {
        margin-bottom: 0;
      }
    }

    /* Inline Code */
    :global(code) {
      background: var(--surface-hover);
      padding: 0.2em 0.4em;
      border-radius: 3px;
      font-family: monospace;
      font-size: 0.9em;
      color: var(--status-perfect);
    }
  }
</style>
