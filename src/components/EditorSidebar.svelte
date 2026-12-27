<script lang="ts">
  import { getContext, untrack } from 'svelte';
  import type { GameStore } from '$stores/gameStore.svelte';
  import GameThumbnail from './GameThumbnail.svelte';
  import ExportPanel from '$components/ankiComponents/ExportPanel.svelte';
  import IconEdit from '~icons/material-symbols/edit';
  import IconDelete from '~icons/material-symbols/delete';
  import IconAdd from '~icons/material-symbols/add';
  import IconArrowUp from '~icons/material-symbols/keyboard-arrow-up';
  import IconArrowDown from '~icons/material-symbols/keyboard-arrow-down';
  import IconBolt from '~icons/material-symbols/bolt';
  import { focusEditable } from '$utils/toolkit/focusEditable';
  import IconClose from '~icons/material-symbols/close-sharp';
  import { playlistTitles, assignCardOrds, hasIllegalStart } from '$features/pgn/pgnMulti';

  let {
    variant = 'inline',
    onSelect,
    onClose,
  }: {
    /** 'inline' = card creation sidebar with editing tools; 'popup' = read-only chapter picker for review */
    variant?: 'inline' | 'popup';
    onSelect?: (idx: number) => void;
    onClose?: () => void;
  } = $props();

  const isPopup = $derived(variant === 'popup');

  const gameStore = getContext<GameStore>('GAME_STORE');

  // Detect if we are in the PGN Editor environment (Anki Decks passed via window)
  const isEditor = !!(window as any).__ANKI_DECKS__;

  // Export Panel Bindings
  // Set when the editor was opened on an existing note (see ExportPanel)
  const editNote = window.__EDITOR_NOTE__;
  let isCloze = $state(!!editNote?.isCloze);

  // Inline editing state (mirrors PgnViewer's comment editing)
  let editingChapterId = $state<string | null>(null);
  let editingStudy = $state(false);

  // Smart derivation: Find the first chapter that isn't a flashcard to establish the baseline study name
  let studyName = $derived(
    gameStore.playlistCache.find((x) => x.section && x.section !== 'Flashcards')?.section || 'Chapters'
  );

  let flashcards = $derived(
    gameStore.playlistCache
      .map((item, idx) => ({ item, idx }))
      .filter((x) => x.item.section === 'Flashcards')
  );

  let contextGames = $derived(
    gameStore.playlistCache
      .map((item, idx) => ({ item, idx }))
      .filter((x) => x.item.section !== 'Flashcards')
  );

  // Default names for unnamed chapters: "Card" on a Basic note, "Cloze N" on a Cloze note
  // (N is the card's Anki cloze number; in review the active cloze ordinal marks a cloze
  // card), "Chapter N" for context
  let titles = $derived(
    playlistTitles(gameStore.playlistCache, {
      numberCards: isCloze || (isPopup && !!window.cId),
      study: true,
    })
  );

  // An illegal position can't be a flashcard, however it got there (import, paste, a new
  // chapter from a position): it goes to the context chapters
  $effect(() => {
    if (isPopup) return;
    const cache = gameStore.playlistCache;
    const isBadCard = (x: (typeof cache)[number]) =>
      x.section === 'Flashcards' && hasIllegalStart(x.pgn);
    if (!cache.some(isBadCard)) return;
    untrack(() => {
      const updated = cache.map((item) =>
        isBadCard(item)
          ? { ...item, section: studyName, pgn: setPgnTag(item.pgn, 'StudyName', studyName) }
          : item,
      );
      gameStore.playlistCache = updated;
      const active = updated[gameStore.activeGameIndex];
      if (active && gameStore.rootGame?.tags) gameStore.rootGame.tags.StudyName = active.section;
    });
  });

  // Keep each flashcard's Anki cloze number up to date (card creation only). An existing note
  // keeps its numbers so review history stays with the right chapter; a new note is numbered
  // in sidebar order.
  $effect(() => {
    if (isPopup) return;
    const mode = !isCloze ? 'none' : editNote ? 'stable' : 'positional';
    const result = assignCardOrds(
      gameStore.playlistCache,
      mode,
      untrack(() => gameStore.cardOrdHighWater),
    );
    untrack(() => {
      if (mode === 'stable') gameStore.cardOrdHighWater = result.highWater;
      if (result.items !== gameStore.playlistCache) gameStore.playlistCache = result.items;
    });
  });

  // Auto-enforce exactly 1 Flashcard when a Basic (Non-Cloze) note is active
  // (card creation only: the review popup must never rewrite the card's chapters)
  $effect(() => {
    if (isPopup) return;
    if (!isCloze && gameStore.playlistCache.length > 0) {
      const cache = gameStore.playlistCache;
      const flashcardCount = cache.filter((x) => x.section === 'Flashcards').length;

      if (flashcardCount !== 1) {
        let foundOne = false;
        let changed = false;
        const updated = cache.map((item) => {
          if (item.section === 'Flashcards') {
            if (!foundOne) {
              foundOne = true;
              return item;
            } else {
              changed = true; // Demote extras
              return {
                ...item,
                section: studyName,
                pgn: setPgnTag(item.pgn, 'StudyName', studyName),
              };
            }
          }
          return item;
        });

        // If zero flashcards existed, promote the first chapter that can be one
        const first = foundOne ? -1 : updated.findIndex((x) => !hasIllegalStart(x.pgn));
        if (first !== -1) {
          changed = true;
          updated[first] = {
            ...updated[first],
            section: 'Flashcards',
            pgn: setPgnTag(updated[first].pgn, 'StudyName', 'Flashcards'),
          };
        }

        if (changed) {
          untrack(() => {
            gameStore.playlistCache = updated;
            if (gameStore.rootGame?.tags) {
              gameStore.rootGame.tags.StudyName = updated[gameStore.activeGameIndex].section;
            }
          });
        }
      }
    }
  });

  function setPgnTag(pgn: string, tag: string, value: string) {
    const regex = new RegExp(`\\[${tag}\\s+".*?"\\]`, 'i');
    if (regex.test(pgn)) {
      return pgn.replace(regex, `[${tag} "${value}"]`);
    } else {
      return `[${tag} "${value}"]\n${pgn}`;
    }
  }

  function renameStudy(newName: string) {
    // Only context chapters belong to the study; flashcards keep their 'Flashcards' section
    const updated = gameStore.playlistCache.map((item) => {
      if (item.section === 'Flashcards') return item;
      return {
        ...item,
        section: newName,
        pgn: setPgnTag(item.pgn, 'StudyName', newName),
      };
    });
    gameStore.playlistCache = updated;

    const active = updated[gameStore.activeGameIndex];
    if (active && active.section !== 'Flashcards' && gameStore.rootGame?.tags) {
      gameStore.rootGame.tags.StudyName = newName;
    }
  }

  function renameChapter(idx: number, newName: string) {
    const updated = [...gameStore.playlistCache];
    const newPgn = setPgnTag(updated[idx].pgn, 'ChapterName', newName);
    updated[idx] = { ...updated[idx], title: newName, pgn: newPgn };
    gameStore.playlistCache = updated;

    if (idx === gameStore.activeGameIndex && gameStore.rootGame?.tags) {
      gameStore.rootGame.tags.ChapterName = newName;
    }
  }

  function handleStudySave(event: FocusEvent | KeyboardEvent) {
    if (!editingStudy) return; // Guard against Enter + blur double-fire
    const target = event.currentTarget as HTMLElement;
    if (!target.isContentEditable) return; // Ignore teardown blur events

    const newName = target.textContent?.trim() || '';
    editingStudy = false;
    // Empty input cancels instead of blanking the name
    if (newName && newName !== studyName) renameStudy(newName);
  }

  function handleChapterSave(idx: number, id: string, oldName: string, event: FocusEvent | KeyboardEvent) {
    if (editingChapterId !== id) return;
    const target = event.currentTarget as HTMLElement;
    if (!target.isContentEditable) return;

    const newName = target.textContent?.trim() || '';
    editingChapterId = null;
    if (newName && newName !== oldName) renameChapter(idx, newName);
  }

  /** Shared key handling for inline editable fields */
  function editableKeydown(
    e: KeyboardEvent & { currentTarget: HTMLElement },
    original: string,
    save: (e: KeyboardEvent) => void,
    cancel: () => void,
  ) {
    // Keep keys away from the row's Enter/Space handler and global board shortcuts
    e.stopPropagation();
    if (e.key === 'Backspace' && e.ctrlKey) {
      e.preventDefault();
      e.currentTarget.textContent = '';
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      save(e);
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
      e.currentTarget.textContent = original;
    }
  }

  function selectChapter(idx: number) {
    gameStore.setActiveGame(idx);
    onSelect?.(idx);
  }

  function deleteChapter(idx: number, e: MouseEvent) {
    e.stopPropagation();
    if (confirm('Are you sure you want to delete this chapter?')) {
      if ((window as any).deletePgn) {
        (window as any).deletePgn(idx);
      }
    }
  }

  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  /** Asks for a PGN or FEN (the start position is offered by default) and adds it to a section */
  function addChapterTo(section: string) {
    const text = prompt('Paste a PGN or FEN for the new chapter:', START_FEN);
    if (text === null) return; // cancelled
    const error = gameStore.addChaptersFromText(text, section);
    if (error) alert(error);
  }

  function toggleFlashcard(idx: number, e: MouseEvent) {
    e.stopPropagation();
    let updated = [...gameStore.playlistCache];
    const item = updated[idx];

    // Prevent turning off the ONLY flashcard in Basic mode
    if (!isCloze && item.section === 'Flashcards') {
      return;
    }

    // Toggle logic
    const newSection = item.section === 'Flashcards' ? studyName : 'Flashcards';

    // If we are moving TO flashcards on a BASIC note, we must swap out the existing flashcard (max 1)
    if (!isCloze && newSection === 'Flashcards') {
      updated = updated.map(existingItem => {
        if (existingItem.section === 'Flashcards') {
           return {
             ...existingItem,
             section: studyName,
             pgn: setPgnTag(existingItem.pgn, 'StudyName', studyName)
           };
        }
        return existingItem;
      });
    }

    const newPgn = setPgnTag(item.pgn, 'StudyName', newSection);
    updated[idx] = { ...updated[idx], section: newSection, pgn: newPgn };

    gameStore.playlistCache = updated;

    // Keep the active tree in sync if we modified the currently viewed game
    if (idx === gameStore.activeGameIndex && gameStore.rootGame?.tags) {
      gameStore.rootGame.tags.StudyName = newSection;
    }

    // A chapter joining the flashcards goes after the existing ones, so it becomes the last
    // card rather than landing wherever it sat among the chapters (and renumbering the others)
    if (newSection === 'Flashcards') {
      const lastFlashcardIdx = updated.findLastIndex(
        (x, i) => i !== idx && x.section === 'Flashcards',
      );
      if (lastFlashcardIdx !== -1) {
        gameStore.reorderPlaylist(idx, idx < lastFlashcardIdx ? lastFlashcardIdx : lastFlashcardIdx + 1);
      }
    }
  }
</script>

{#snippet gameItemNode(mappedItem: any, i: number, groupArray: any[])}
  {@const { item, idx } = mappedItem}
  {@const isEditing = editingChapterId === item.id}
  {@const title = titles[idx] ?? item.title}
  {@const isIllegal = !isPopup && hasIllegalStart(item.pgn)}
  {@const isOnlyCard = !isCloze && item.section === 'Flashcards'}
  <div
    class="game-item"
    role="button"
    tabindex="0"
    class:active={idx === gameStore.activeGameIndex}
    onclick={() => selectChapter(idx)}
    onmousedown={(e: MouseEvent) => {
      // Middle click deletes the chapter (editor only), with the same confirmation as the
      // button. Acts on the press: on Linux, Anki's web view keeps the middle button's release
      // for middle-click paste, so auxclick never reaches the page.
      if (e.button !== 1 || isPopup) return;
      e.preventDefault();
      deleteChapter(idx, e);
    }}
    onkeydown={(e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectChapter(idx);
      }
    }}
  >
    <div style="pointer-events: none; display: flex;">
      <!-- Drawn once, so a position changed in the board editor needs a new one -->
      {#key item.fen}
        <GameThumbnail fen={item.fen} lastMove={item.lastMove} />
      {/key}
    </div>
    <div class="item-details">
      <div class="title-row">
        {#key isEditing}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <span
            class="title"
            class:is-editing={isEditing}
            title={isEditing ? undefined : title}
            contenteditable={isEditing ? 'plaintext-only' : false}
            use:focusEditable={isEditing}
            ondblclick={(e) => {
              if (isPopup) return;
              e.stopPropagation();
              editingChapterId = item.id;
            }}
            onclick={(e) => isEditing && e.stopPropagation()}
            onblur={(e) => handleChapterSave(idx, item.id, title, e)}
            onkeydown={(e) =>
              isEditing &&
              editableKeydown(
                e,
                title,
                (ev) => handleChapterSave(idx, item.id, title, ev),
                () => (editingChapterId = null),
              )}
            role="textbox"
            tabindex={isEditing ? 0 : -1}
          >{title}</span>
        {/key}
        {#if !isPopup}
        <div class="action-buttons">
          <button
            class="action-btn"
            title="Rename Chapter"
            onclick={(e) => {
              e.stopPropagation();
              editingChapterId = item.id;
            }}
          >
            <IconEdit />
          </button>
          <button
            class="action-btn"
            title={isIllegal ? "An illegal position can't be a flashcard" : item.section === 'Flashcards' ? 'Move to Context' : (isCloze ? 'Move to Flashcards' : 'Set as Flashcard')}
            onclick={(e) => toggleFlashcard(idx, e)}
            disabled={isOnlyCard || isIllegal}
            style={isOnlyCard || isIllegal ? 'opacity: 0.3; cursor: default;' : ''}
          >
            <IconBolt />
          </button>
          {#if i > 0}
            <button
              class="action-btn"
              title="Move Up"
              onclick={(e) => { e.stopPropagation(); gameStore.reorderPlaylist(idx, groupArray[i - 1].idx); }}
            >
              <IconArrowUp />
            </button>
          {/if}
          {#if i < groupArray.length - 1}
            <button
              class="action-btn"
              title="Move Down"
              onclick={(e) => { e.stopPropagation(); gameStore.reorderPlaylist(idx, groupArray[i + 1].idx); }}
            >
              <IconArrowDown />
            </button>
          {/if}
          <button
            class="action-btn delete-btn"
            title="Delete Chapter"
            onclick={(e) => deleteChapter(idx, e)}
          >
            <IconDelete />
          </button>
        </div>
        {/if}
      </div>
      {#if item.section === 'Flashcards'}
        <!-- A renamed card no longer shows its cloze number in the title, so it goes underneath -->
        {@const showClozeNumber = !!item.title && !!item.cardOrd}
        {@const isBlank = !isPopup && gameStore.isChapterBlank(idx)}
        {@const isEngine = gameStore.isChapterEngineCard(idx)}
        {#if showClozeNumber || isBlank || isEngine}
          <div class="sub-row">
            {#if showClozeNumber}
              <span class="cloze-number" title="This card's cloze number in Anki">
                Cloze {item.cardOrd}
              </span>
            {/if}
            {#if isEngine}
              <span class="cloze-number" title="Played against the engine in review">
                Engine Card
              </span>
            {/if}
            {#if isBlank}
              <span class="blank-warning" title="This card has no moves, so it can't be created yet. Add moves or make it an engine card">
                Blank Card
              </span>
            {/if}
          </div>
        {/if}
      {:else if isIllegal}
        <div class="sub-row">
          <span
            class="blank-warning"
            title="This position can't occur in a game, so it can only be a context chapter"
          >
            Illegal position
          </span>
        </div>
      {/if}
    </div>
  </div>
{/snippet}

<aside id="editor-sidebar" class:popup={isPopup}>
  {#if isEditor}
    <div class="sidebar-header">
      <h3>Export Card</h3>
      <ExportPanel bind:isCloze />
    </div>
  {/if}
  <div class="playlist-header">
    <div class="header-title-row">
      <h3 title={editingStudy ? undefined : studyName}>
        {#key editingStudy}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <span
            class="study-name"
            class:is-editing={editingStudy}
            contenteditable={editingStudy ? 'plaintext-only' : false}
            use:focusEditable={editingStudy}
            ondblclick={() => {
              if (!isPopup && gameStore.playlistCache.length > 0) editingStudy = true;
            }}
            onblur={handleStudySave}
            onkeydown={(e) =>
              editingStudy &&
              editableKeydown(e, studyName, handleStudySave, () => (editingStudy = false))}
            role="textbox"
            tabindex={editingStudy ? 0 : -1}
          >{studyName}</span>
        {/key}
        <span class="study-count">({gameStore.playlistCache.length})</span>
      </h3>
      {#if isPopup}
        <button class="action-btn" title="Close" onclick={() => onClose?.()}>
          <IconClose />
        </button>
      {:else if gameStore.playlistCache.length > 0}
        <button class="action-btn" title="Rename Study" onclick={() => (editingStudy = true)}>
          <IconEdit />
        </button>
      {/if}
    </div>
  </div>

  <div class="game-list">

    {#if flashcards.length > 0 || (!isPopup && isCloze)}
      <div class="section-header">
        <div class="section-divider">{isCloze ? 'Flashcards' : 'Flashcard'}</div>
        <!-- A Basic note has exactly one flashcard, so there is nothing to add to -->
        {#if !isPopup && isCloze}
          <button
            class="add-section-btn"
            title="Add a card from a PGN or FEN"
            onclick={() => addChapterTo('Flashcards')}
          >
            <IconAdd />
          </button>
        {/if}
      </div>
      <hr />
      {#each flashcards as mappedItem, i (mappedItem.item.id)}
        {@render gameItemNode(mappedItem, i, flashcards)}
      {/each}
    {/if}

    {#if contextGames.length > 0 || !isPopup}
      <div class="section-header">
        <div class="section-divider">Context</div>
        {#if !isPopup}
          <button
            class="add-section-btn"
            title="Add a context chapter from a PGN or FEN"
            onclick={() => addChapterTo(studyName)}
          >
            <IconAdd />
          </button>
        {/if}
      </div>
      <hr />
      {#each contextGames as mappedItem, i (mappedItem.item.id)}
        {@render gameItemNode(mappedItem, i, contextGames)}
      {/each}
    {/if}
  </div>

</aside>

<style lang="scss">
  #editor-sidebar {
    grid-area: three;
    background: var(--surface-primary);
    color: var(--text-primary);
    border: var(--border-thin);
    border-radius: var(--border-radius-global);
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-main);
    overflow: hidden;
    height: 100%;
    max-height: var(--board-size);

    /* Review chapter picker */
    &.popup {
      grid-area: auto;
      width: min(450px, 92vw);
      height: auto;
      max-height: min(80dvh, 700px);
    }
  }

  .sidebar-header {
    padding: 0.75rem;
    border-bottom: var(--border-thin);
    background: var(--surface-secondary);
    display: flex;
    flex-direction: column;
    gap: 0.5rem;

    h3 {
      margin: 0;
      font-size: 0.9rem;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--text-muted);
    }
  }

  .playlist-header {
    padding: 0.5rem 0.75rem;
    border-bottom: var(--border-thin);
    background: var(--surface-primary);

    .header-title-row {
      display: flex;
      justify-content: space-between;
      align-items: center;

      h3 {
        margin: 0;
        font-size: 1rem;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        flex: 1;
        min-width: 0;
      }

      .study-name {
        border-radius: 3px;
        padding: 0 2px;
        &.is-editing {
          cursor: text;
        }
      }

      .study-count {
        color: var(--text-muted);
        font-weight: normal;
      }
    }
  }

  /* Matches PgnViewer's inline comment editing look */
  .is-editing {
    outline: 1px dashed var(--surface-interactive, #2196f3);
    outline-offset: -1px;
    background: var(--surface-hover);
    color: var(--text-primary);
  }

  .action-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    padding: 0.2rem;
    border-radius: 4px;

    &:hover {
      color: var(--text-primary);
      background: var(--surface-secondary);
    }

    &.delete-btn:hover {
      color: var(--status-fail);
    }
  }

  .game-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.5rem;
    overflow-y: auto;
    flex: 1;
    min-height: 0; /* allow the list to shrink and scroll inside a max-height container */

    hr {
      margin-top: -0.25rem;
      width: 100%;
      flex-shrink: 0; /* Ensures the flex container doesn't squish the hr height to 0 */
    }

    .game-item {
      background: var(--surface-secondary);
      color: var(--text-primary);
      border: var(--border-thin);
      padding: 0.5rem;
      border-radius: var(--border-radius-global);
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 1rem;
      text-align: left;
      transition: background 0.2s, box-shadow 0.1s;

      &:hover {
        color: var(--surface-primary);
        background: var(--surface-interactive-hover);
      }

      &.active {
        border-color: var(--status-pass);
        border-width: 2px;
        background: var(--surface-interactive-hover);
        color: var(--surface-primary);
      }

      .item-details {
        flex: 1;
        display: flex;
        flex-direction: column;
        overflow: hidden;

        .title-row {
          display: flex;
          justify-content: space-between;
          align-items: center;

          .title {
            flex: 1;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            font-weight: 600;
            border-radius: 3px;
            padding: 0 2px;

            &.is-editing {
              text-overflow: clip;
              cursor: text;
            }
          }

          .action-buttons {
            display: flex;
            opacity: 0; /* hide until hover */
            transition: opacity 0.2s;
            gap: 2px;

            /* Inherit the high-contrast text color from the hovered row */
            .action-btn {
              color: inherit;
              opacity: 0.6;
              transition:
                opacity 0.2s,
                background 0.2s;

              &:hover {
                opacity: 1;
                color: inherit;
                background: rgba(128, 128, 128, 0.25);
              }

              &.delete-btn:hover {
                color: var(--status-fail);
                opacity: 1;
              }
            }
          }
        }
      }

      /* Show action buttons when the game item is hovered */
      .sub-row {
        display: flex;
        gap: 0.5rem;
        align-items: baseline;
      }

      /* Follows the row's text colour, so it stays readable on hovered and active rows */
      .cloze-number {
        font-size: 0.7rem;
        opacity: 0.7;
        white-space: nowrap;
      }

      .blank-warning {
        font-size: 0.7rem;
        font-weight: 600;
        color: var(--status-inac);

        /* The pale yellow is unreadable on the light theme's background */
        :global(.light-theme) & {
          color: #a16207;
        }
      }

      /* Hovered and active rows have a light background: use a dark amber there */
      &:hover .blank-warning,
      &.active .blank-warning {
        color: #854d0e;
      }

      &:hover .item-details .title-row .action-buttons,
      &.active .item-details .title-row .action-buttons {
        opacity: 1;
      }
    }
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;

    .add-section-btn {
      all: unset;
      display: flex;
      align-items: center;
      padding: 0.1rem;
      border-radius: 4px;
      color: var(--text-muted);
      cursor: pointer;

      &:hover {
        color: var(--text-primary);
        background: var(--surface-hover);
      }

      &:focus-visible {
        outline: 1px solid blue;
      }
    }
  }
</style>
