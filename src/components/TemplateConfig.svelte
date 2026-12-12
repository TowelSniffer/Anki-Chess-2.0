<script lang="ts">
  import { slide } from 'svelte/transition';
  import { userConfig } from '$stores/userConfig.svelte';
  import { getConfigMenuData } from '$utils/configs/menu';
  import CustomInputs from '$components/uiUtility/CustomInputs.svelte';
  import defaultConfig from '$anki/default_config.json';
  import { generateFrontHtml } from '$anki/ankiConnect';
  import backTemplate from '$anki/back.html?raw';
  import defaultCss from '$anki/style.css?raw';
  import { clickOutside } from '$utils/toolkit/clickOutside';

  import IconAdd from '~icons/material-symbols/add';
  import IconDelete from '~icons/material-symbols/delete';
  import IconSave from '~icons/material-symbols/save';
  import IconClose from '~icons/material-symbols/close';
  import IconCopy from '~icons/material-symbols/content-copy-sharp';
  import IconArrowRight from '~icons/material-symbols/keyboard-arrow-right';

  // DEV OVERLAY PROP
  let { onClose = undefined }: { onClose?: () => void } = $props();

  let isPortrait = $state(false);
  let isSidebarCollapsed = $state(false);
  let touchStartX = $state(0);

  // Track Orientation
  $effect(() => {
    const mql = window.matchMedia('(orientation: portrait)');
    const onChange = (e: MediaQueryListEvent | MediaQueryList) => {
      isPortrait = e.matches;
      isSidebarCollapsed = e.matches;
    };
    onChange(mql);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  });

  // Load Data
  let initialModels = (window as any).__CHESS_MODEL_CONFIGS__;
  let isReviewerFallback = $state(false);

  if (!initialModels && (window as any).CARD_CONFIG) {
    // Reviewer Mode fallback (Single Note Type Context)
    initialModels = [
      {
        modelName: (window as any).CARD_CONFIG.modelName,
        cards: [
          {
            cardName: (window as any).CARD_CONFIG.cardName,
            config: $state.snapshot(userConfig.opts),
          },
        ],
      },
    ];
    isReviewerFallback = true;
  } else if (!initialModels) {
    initialModels = [];
  }

  // Settings added after a card type was saved aren't in its stored config yet: fill them in
  // from the defaults, so they show a value (and the save button doesn't light up for them)
  for (const model of initialModels) {
    for (const card of model.cards ?? []) {
      card.config = { ...defaultConfig, ...card.config };
    }
  }

  let models = $state(initialModels);
  let activeModelIdx = $state(0);
  let activeCardIdx = $state(0);
  let initialPayloadJSON = $state(JSON.stringify(models));

  let activeModel = $derived(models[activeModelIdx]);
  let activeCard = $derived(activeModel?.cards[activeCardIdx]);

  // Derive the complete current state dynamically, injecting the active config
  let currentPayloadJSON = $derived.by(() => {
    if (models.length === 0) return '[]';
    const snapshot = structuredClone($state.snapshot(models));
    if (snapshot[activeModelIdx] && snapshot[activeModelIdx].cards[activeCardIdx]) {
      snapshot[activeModelIdx].cards[activeCardIdx].config = $state.snapshot(userConfig.opts);
    }
    return JSON.stringify(snapshot);
  });

  let hasChanges = $derived(currentPayloadJSON !== initialPayloadJSON);

  $effect(() => {
    if (activeCard) {
      userConfig.opts = { ...activeCard.config };
    }
  });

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

  function switchCard(newModelIdx: number, newCardIdx: number) {
    if (activeCard) {
      activeCard.config = $state.snapshot(userConfig.opts);
    }
    activeModelIdx = newModelIdx;
    activeCardIdx = newCardIdx;
  }

  // Fetch Menu Layout
  let fullMenu = $derived(getConfigMenuData());
  let sidebarTabs = $derived.by(() => fullMenu.filter((item) => item.children));

  let activeTabLabel = $state<string | undefined>();
  let activeTab = $derived(sidebarTabs.find((t) => t.label === activeTabLabel) || sidebarTabs[0]);

  // Select Option Builders
  let modelOptions = $derived.by(() => {
    return models.map((m: any, i: number) => ({
      label: m.modelName,
      value: i,
    }));
  });

  let cardOptions = $derived.by(() => {
    if (!activeModel) return [];
    return activeModel.cards.map((c: any, i: number) => ({
      label: c.cardName,
      value: i,
    }));
  });

  // --- Handlers ---
  function updateBaselineStructure(
    action: string,
    name?: string,
    model: { isCloze?: boolean; cardName?: string } = {},
  ) {
    let baseline = JSON.parse(initialPayloadJSON);

    switch (action) {
      case 'addModel':
        baseline.push({
          modelName: name,
          isCloze: !!model.isCloze,
          cards: [
            { cardName: model.cardName ?? STANDARD_TEMPLATE_NAME, config: structuredClone(defaultConfig) },
          ],
        });
        break;
      case 'addCard':
        if (baseline[activeModelIdx]) {
          baseline[activeModelIdx].cards.push({
            cardName: name,
            config: $state.snapshot(userConfig.opts),
          });
        }
        break;
      case 'deleteModel':
        baseline.splice(activeModelIdx, 1);
        break;
      case 'deleteCard':
        if (baseline[activeModelIdx]) {
          baseline[activeModelIdx].cards.splice(activeCardIdx, 1);
        }
        break;
    }

    initialPayloadJSON = JSON.stringify(baseline);
  }

  // Template names the add-on gives new note types (models.py), which card settings are saved by
  const STANDARD_TEMPLATE_NAME = 'Card 1';
  const CLOZE_TEMPLATE_NAME = 'Cloze Template';

  // --- New note type dialog ---
  let newModelOpen = $state(false);
  let newModelName = $state('');
  let newModelCloze = $state(false);

  /** Puts the cursor in the dialog's first text box when it opens */
  function focusFirstInput(node: HTMLElement) {
    node.querySelector('input')?.focus();
  }

  function handleNewModel() {
    newModelName = '';
    newModelCloze = false;
    newModelOpen = true;
  }

  function createNewModel() {
    const name = newModelName.trim();
    if (!name) return;
    if (models.some((m: any) => m.modelName === name)) {
      alert(`A note type called "${name}" already exists.`);
      return;
    }
    const isCloze = newModelCloze;
    newModelOpen = false;

    const addToList = () => {
      const cardName = isCloze ? CLOZE_TEMPLATE_NAME : STANDARD_TEMPLATE_NAME;
      updateBaselineStructure('addModel', name, { isCloze, cardName });
      models.push({
        modelName: name,
        isCloze,
        cards: [{ cardName, config: structuredClone(defaultConfig) }],
      });
      switchCard(models.length - 1, 0);
    };

    const w = window as any;
    if (typeof w.pycmd === 'undefined') {
      addToList(); // dev server: no Anki to create it in
      return;
    }
    const payload = JSON.stringify({
      modelName: name,
      isCloze,
      frontHtml: generateFrontHtml(defaultConfig),
      backHtml: backTemplate,
      css: defaultCss,
    });
    // The add-on answers true once the note type exists (it shows its own error otherwise)
    w.pycmd(`chessRs:createNoteType:${payload}`, (created: unknown) => {
      if (created === true) addToList();
    });
  }

  async function handleNewCard() {
    const name = prompt('Enter new Card name:');
    if (name && activeModel) {
      const w = window as any;
      if (typeof w.pycmd !== 'undefined') {
        const payload = JSON.stringify({
          modelName: activeModel.modelName,
          cardName: name,
          // Use current config so Anki DB matches local Svelte state
          frontHtml: generateFrontHtml($state.snapshot(userConfig.opts)),
          backHtml: backTemplate,
        });
        w.pycmd(`chessRs:addCard:${payload}`);
      }

      updateBaselineStructure('addCard', name);

      activeModel.cards.push({ cardName: name, config: $state.snapshot(userConfig.opts) });
      switchCard(activeModelIdx, activeModel.cards.length - 1);
    }
  }

  async function handleDeleteModel() {
    if (
      confirm(
        `Delete ${activeModel.modelName}?\n\nWARNING: This will delete all Anki notes associated with this type.`,
      )
    ) {
      const w = window as any;
      if (typeof w.pycmd !== 'undefined') {
        const payload = JSON.stringify({ modelName: activeModel.modelName });
        w.pycmd(`chessRs:deleteModel:${payload}`);
      }

      updateBaselineStructure('deleteModel');

      models.splice(activeModelIdx, 1);
      switchCard(0, 0);
    }
  }

  async function handleDeleteCard() {
    if (confirm(`Delete ${activeCard.cardName}?`)) {
      const w = window as any;
      if (typeof w.pycmd !== 'undefined') {
        const payload = JSON.stringify({
          modelName: activeModel.modelName,
          cardName: activeCard.cardName,
        });
        w.pycmd(`chessRs:deleteCard:${payload}`);
      }

      updateBaselineStructure('deleteCard');

      activeModel.cards.splice(activeCardIdx, 1);
      switchCard(activeModelIdx, 0);
    }
  }

  async function saveToAnki() {
    if (activeCard) {
      activeCard.config = $state.snapshot(userConfig.opts);
    }

    const payload = JSON.stringify($state.snapshot(models));
    const w = window as any;

    let retries = 0;
    while (typeof w.pycmd === 'undefined' && retries < 40) {
      await new Promise((r) => setTimeout(r, 50));
      retries++;
    }

    if (typeof w.pycmd !== 'undefined') {
      try {
        w.pycmd(`chessRs:saveAll:${payload}`);
        initialPayloadJSON = currentPayloadJSON;
      } catch (e) {
        alert('Bridge Error: Failed to send data to Anki.');
      }
    } else {
      // Fallback: Copy to Clipboard for Web/Mobile
      try {
        const frontHtml = generateFrontHtml($state.snapshot(userConfig.opts));
        navigator.clipboard.writeText(frontHtml);
        alert(
          'Config copied to clipboard!\n\nPaste this over your entire Front Template in Anki to update settings.',
        );
        initialPayloadJSON = currentPayloadJSON;
      } catch (e) {
        alert('Failed to copy to clipboard. Ensure you have clipboard permissions.');
      }
    }
  }
</script>

<!-- Touch handlers are swipe gestures for the sidebar, not controls -->
<div
  class="addon-layout"
  role="presentation"
  ontouchstart={handleTouchStart}
  ontouchend={handleTouchEnd}
  use:clickOutside={() => onClose?.()}
>
  <header class="header-bar">

    {#if models.length > 0}
      <div class="selectors">
        {#if isReviewerFallback}
          <div class="control-group">
            <span style="font-size: 1.1em; color: var(--text-primary);">
              <b>Note:</b>&nbsp;{activeModel.modelName}
            </span>
            <span style="color: var(--text-muted); margin-left: 0.5em; font-size: 1em;">
              <b>Card:</b>&nbsp;{activeCard.cardName}
            </span>
          </div>
        {:else}
          <div class="control-group">
            <CustomInputs
              type="select"
              label="Type"
              value={activeModelIdx}
              onChange={(val) => {
                if (typeof val === 'number') switchCard(val, 0);
              }}
              options={modelOptions}
              width="200px"
            />
            <button class="icon-action" onclick={handleNewModel} title="New Note Type"
              ><IconAdd /></button
            >
            <button
              class="icon-action danger"
              onclick={handleDeleteModel}
              disabled={models.length <= 1}
              title="Delete Note Type"><IconDelete /></button
            >
          </div>

          <div class="control-group">
            <CustomInputs
              type="select"
              label="Card"
              value={activeCardIdx}
              onChange={(val) => {
                if (typeof val === 'number') switchCard(activeModelIdx, val);
              }}
              options={cardOptions}
              width="200px"
            />
            <!-- A cloze note type has a single template: Anki makes its cards from the cloze numbers -->
            <button
              class="icon-action"
              onclick={handleNewCard}
              disabled={!!activeModel?.isCloze}
              title={activeModel?.isCloze
                ? 'Cloze note types have one card template (cards come from cloze numbers)'
                : 'New Card Side'}><IconAdd /></button
            >
            <button
              class="icon-action danger"
              onclick={handleDeleteCard}
              disabled={activeModel?.cards.length <= 1}
              title="Delete Card Side"><IconDelete /></button
            >
          </div>
        {/if}
      </div>
    {:else}
      <span class="no-data center-absolute"
        >Install the <a href="https://ankiweb.net/shared/info/1300975327">add-on</a> for config management.</span
      >
    {/if}

    <div class="header-right">
      <button class="save-btn" onclick={saveToAnki} disabled={models.length === 0 || !hasChanges}>
        {#if userConfig.hasAddon || (window as any).__CHESS_MODEL_CONFIGS__}
          <IconSave /> Save
        {:else}
          <IconCopy /> Copy HTML
        {/if}
      </button>

      <!-- REVIEW ONLY EXIT BUTTON -->
      {#if onClose}
        <button class="close-btn" onclick={onClose} title="Close Dev Overlay">
          <IconClose />
        </button>
      {/if}
    </div>
  </header>

  <div class="main-body">
    <nav
      class="sidebar"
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

      {#each sidebarTabs as tab}
        <button
          class="tab-btn"
          class:active={activeTab?.label === tab.label}
          onclick={() => {
            activeTabLabel = tab.label;
            if (isPortrait) isSidebarCollapsed = true;
          }}
          title={isPortrait && isSidebarCollapsed ? tab.label : ''}
        >
          {#if tab.icon}
            <span class="tab-icon">
              {#if typeof tab.icon === 'string'}
                <span class="material-symbols-sharp">{tab.icon}</span>
              {:else}
                <tab.icon />
              {/if}
            </span>
          {/if}
          <span class="tab-label">{tab.label}</span>
        </button>
      {/each}
    </nav>

    <!-- Tapping the content collapses the sidebar on narrow screens (a convenience; the
         sidebar has its own toggle) -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <main
      class="content-area"
      onclick={() => {
        if (isPortrait && !isSidebarCollapsed) isSidebarCollapsed = true;
      }}
    >
      {#key activeTabLabel}
        {#if activeTab && activeTab.children}
          <div class="settings-group">
            <h3 class="section-title">{activeTab.label}</h3>

            <div class="settings-list">
              {#each activeTab.children as item}
                {#if item.type === 'separator'}
                  <div class="separator"></div>
                {:else if item && item.type !== 'action'}
                  <div
                    class="setting-row"
                    class:sub-item={item.indent}
                    transition:slide={{ duration: 250 }}
                  >
                    <div class="setting-info">
                      <span class="setting-label">{item.label}</span>
                      {#if item.tooltip}<span class="setting-desc">{item.tooltip}</span>{/if}
                    </div>
                    <div class="setting-control">
                      <CustomInputs
                        type={item.type as 'number' | 'select' | 'toggle'}
                        value={item.type === 'toggle' ? item.checked : item.value}
                        onChange={item.type === 'toggle' ? item.onToggle : item.onChange}
                        options={item.options}
                        min={item.min}
                        max={item.max}
                        step={item.step}
                      />
                    </div>
                  </div>
                {/if}
              {/each}
            </div>
          </div>
        {/if}
      {/key}
    </main>
  </div>
</div>


{#if newModelOpen}
  <div class="new-model-backdrop" onclick={() => (newModelOpen = false)} role="presentation">
    <!-- svelte-ignore a11y_click_events_have_key_events (only stops clicks reaching the backdrop) -->
    <div
      class="new-model-dialog"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') createNewModel();
        if (e.key === 'Escape') newModelOpen = false;
      }}
      role="dialog"
      aria-modal="true"
      aria-label="New Note Type"
      tabindex="-1"
      use:focusFirstInput
    >
      <h3>New Note Type</h3>
      <CustomInputs
        type="text"
        label="Name"
        value={newModelName}
        onChange={(v) => (newModelName = v)}
      />
      <CustomInputs
        type="toggle"
        label="Cloze"
        value={newModelCloze}
        onChange={(v) => (newModelCloze = v)}
      />
      <p class="new-model-hint">
        {newModelCloze
          ? 'One note makes a card for each chapter marked as a flashcard.'
          : 'One note makes one card.'}
      </p>
      <div class="new-model-actions">
        <button class="btn-cancel" onclick={() => (newModelOpen = false)}>Cancel</button>
        <button class="btn-create" onclick={createNewModel} disabled={!newModelName.trim()}>
          Create
        </button>
      </div>
    </div>
  </div>
{/if}

<style lang="scss">
  @use '$scss/_components/_settings-layout.scss';

  .new-model-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.6);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 99999;
  }

  .new-model-dialog {
    background: var(--surface-primary);
    color: var(--text-primary);
    border: var(--border-thin);
    border-radius: 8px;
    width: 320px;
    max-width: 90vw;
    padding: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    outline: none;

    h3 {
      margin: 0;
      font-size: 1.1rem;
    }

    :global(.control-item) {
      justify-content: space-between;
    }
  }

  .new-model-hint {
    margin: 0;
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .new-model-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;

    button {
      all: unset;
      padding: 0.4rem 1rem;
      border-radius: 4px;
      border: var(--border-thin);
      cursor: pointer;
      font-size: 0.9rem;

      &:hover:not(:disabled) {
        background: var(--surface-hover);
      }

      &:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
    }

    .btn-create {
      background: var(--status-pass);
      color: var(--surface-primary);
      font-weight: 600;
    }
  }

  .header-bar {
    .selectors {
      flex: 1; /* Take up all available unused space */
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 0.5rem;
      background: var(--surface-primary);
      padding: 0.2rem 0.5rem;
      border-radius: var(--border-radius-global);
      border: var(--border-thin);
    }
    /* EMPTY STATE */
    .center-absolute {
      flex: 1;
      text-align: center;
      color: var(--text-muted);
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
  .setting-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 1.2rem 0;

    .setting-info {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      max-width: 70%;
    }

    .setting-label {
      font-weight: 600;
      font-size: 1rem;
    }

    .setting-control {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      min-width: 120px;
    }
    .setting-desc {
      font-size: 0.85rem;
      color: var(--text-muted);
      line-height: 1.4;
    }

    /* Hide border if followed by a separator */
    &:has(+ .separator) {
      border-bottom: none;
    }

    /* If followed by an indented child, remove the border and tighten the gap */
    &:has(+ .sub-item) {
      padding-bottom: 1.5rem;
    }

    &:last-child {
      border-bottom: none;
    }

    /* Styles for the dependent child option */
    &.sub-item {
      padding-top: 0.4rem;
      padding-bottom: 0.8rem; /* Keep the bottom tight too */
      padding-left: 2rem;
      border-bottom: none; /* Sub-items shouldn't have bottom borders */
      position: relative;

      /* Optional: Add a subtle vertical line connecting it to the parent */
      &::before {
        content: '';
        position: absolute;
        left: 0.8rem;
        top: -0.8rem; /* Stretch up to the parent */
        bottom: 1.2rem;
        width: 2px;
        background: var(--surface-hover);
        border-radius: 2px;
      }

      /* If multiple sub-items are chained together, keep them tight */
      &:has(+ .sub-item) {
        border-bottom: none;
        padding-bottom: 0.4rem;
        &::before {
          bottom: -0.4rem; /* Stretch line down to the next child */
        }
      }
    }
  }

  .sidebar .tab-btn .tab-icon {
    font-size: 1.2rem;
    display: flex;
  }

  .separator {
    height: 1px;
    /* Make the section break slightly more distinct than a standard row border */
    background: var(--text-muted);
    opacity: 0.3;
    margin: 1rem 0; /* Add nice breathing room between groups */
  }

  /* --- Mobile Overlay Overrides --- */
  @media (orientation: portrait) {
    .main-body {
      position: relative; /* Anchor for absolute sidebar */
    }

    .sidebar {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      z-index: 10;
      width: 200px;
      background: var(--surface-secondary);
      transition: width 0.2s ease-in-out;
      overflow-x: hidden;
      box-shadow: 2px 0 8px rgba(0, 0, 0, 0.3);

      &.collapsed {
        width: 50px;
        box-shadow: none;

        :global(.tab-label) {
          opacity: 0;
        }
      }

      .collapse-btn {
        all: unset;
        box-sizing: border-box;
        width: 200px;
        padding: 0.6rem 1rem;
        display: flex;
        align-items: center;
        cursor: pointer;
        font-size: 1.5rem;
        color: var(--text-primary);

        &:hover {
          background: var(--surface-hover);
        }

        .arrow-icon {
          display: flex;
          transition: transform 0.3s ease-in-out;

          &.flipped {
            transform: rotateY(180deg);
          }
        }
      }

      .tab-btn {
        width: 200px;
        box-sizing: border-box;
        white-space: nowrap; /* Prevents text from breaking during transition */
      }
    }

    .content-area {
      margin-left: 50px;
    }
  }
</style>
