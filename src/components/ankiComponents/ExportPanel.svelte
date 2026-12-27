<script lang="ts">
  import { buildNoteFields, FLASHCARD_SECTION, hasIllegalStart } from '$features/pgn/pgnMulti';
  import type { GameStore } from '$stores/gameStore.svelte';
  import IconAdd from '~icons/material-symbols/add';
  import IconSave from '~icons/material-symbols/save-sharp';
  import CustomInputs from '$components/uiUtility/CustomInputs.svelte';
  import { getContext } from 'svelte';

  const gameStore = getContext<GameStore>('GAME_STORE');

  let { isCloze = $bindable(false) } = $props();

  // Set when the editor was opened on an existing note: the panel then saves back to that
  // note (its deck and note type are fixed) instead of adding a new one.
  const editNote = window.__EDITOR_NOTE__;

  let decks = (window as any).__ANKI_DECKS__ || [];
  let validNoteTypes = (window as any).__ANKI_NOTE_TYPES__ || [];
  let allModelsInfo = (window as any).__ANKI_MODELS_INFO__ || [];

  // Filter down to only valid chess note types
  let modelsInfo = allModelsInfo.filter(
    (m: any) => validNoteTypes.includes(m.name) || m.hasPgn
  );

  // Map to the format CustomInputs expects using the structured modelsInfo
  let deckOptions = decks.map((d: string, i: number) => ({ label: d, value: i }));
  let noteOptions = modelsInfo.map((m: any, i: number) => ({ label: m.name, value: i }));

  const savedDeckName = (window as any).__LAST_DECK__ || '';
  const savedNoteName = (window as any).__LAST_NOTE__ || '';

  let initialDeckIdx = Math.max(0, decks.indexOf(savedDeckName));
  let initialNoteIdx = Math.max(0, modelsInfo.findIndex((m: any) => m.name === savedNoteName));

  let selectedDeckIdx = $state(initialDeckIdx);
  let selectedNoteIdx = $state(initialNoteIdx);

  // Sync to Python config whenever dropdowns change
  $effect(() => {
    if (editNote) {
      isCloze = editNote.isCloze;
      window.cId = isCloze ? '1' : undefined;
      return;
    }
    const selectedModel = modelsInfo[selectedNoteIdx];
    if (decks[selectedDeckIdx] && selectedModel) {
      const payload = JSON.stringify({
        deck: decks[selectedDeckIdx],
        note: selectedModel.name,
      });
      const w = window as any;
      if (typeof w.pycmd !== 'undefined') {
        w.pycmd(`chessRs:saveExportTargets:${payload}`);
      }

      // Update our external binding so EditorSidebar knows what UI to render
      isCloze = !!selectedModel.isCloze;
      if (isCloze) {
        window.cId = '1';
      } else {
        window.cId = undefined;
      }
    }
  });

  $effect(() => {
    gameStore.isClozeNote = isCloze;
  });

  // What the editor resets to once a card is created: one empty flashcard chapter
  const BLANK_CARD_PGN = '[StudyName "Flashcards"]\n\n*';

  let flashcardCount = $derived(
    gameStore.playlistCache.filter((x) => x.section === 'Flashcards').length,
  );

  // Every flashcard chapter needs moves, or to be an engine card; context chapters may be empty
  let blankCardCount = $derived(gameStore.blankCardIndexes.length);

  type NoteFields = NonNullable<ReturnType<typeof buildNoteFields>>;

  function handleCreateCard() {
    // 1. Force a save of the current active board to ensure the cache is fresh
    if ((window as any).saveCurPgn) (window as any).saveCurPgn();

    if (flashcardCount === 0) {
      return alert('You must assign at least one chapter to the Flashcards section.');
    }
    // A position still open in the board editor is only checked now, on saving
    if (gameStore.playlistCache.some((x) => x.section === FLASHCARD_SECTION && hasIllegalStart(x.pgn))) {
      return alert("An illegal position can't be a flashcard. Fix the position or move it to Context.");
    }
    if (gameStore.blankCardIndexes.length > 0) {
      return alert('A flashcard chapter has no moves. Add moves, make it an engine card, or move it to Context.');
    }

    // 2. All chapters go into the one note, with the tag and cloze field that point each
    //    card at its chapter
    const fields = buildNoteFields(gameStore.playlistCache, isCloze);
    if (!fields) return alert('No moves to export.');

    if (typeof (window as any).pycmd === 'undefined') return;
    if (editNote) saveExistingNote(fields);
    else createNote(fields);
  }

  function createNote(fields: NoteFields) {
    const payload = JSON.stringify({
      deckName: decks[selectedDeckIdx],
      noteTypeName: modelsInfo[selectedNoteIdx]?.name, // Fixes the 'None' error
      pgnData: fields.pgn,
      clozeField: fields.clozeField,
    });

    (window as any).pycmd(`chessRs:createNewCard:${payload}`, (created: unknown) => {
      // The addon answers true once the note exists. On a failure (or an older addon,
      // which answers nothing) the chapters stay loaded so no work is lost.
      if (created === true) gameStore.loadFromRawString(BLANK_CARD_PGN);
    });
  }

  function saveExistingNote(fields: NoteFields, force = false) {
    if (!editNote) return;

    // Cloze numbers the note had on opening that no flashcard holds any more: their cards
    // (and review history) go when the note is saved
    const removedOrds = isCloze
      ? gameStore.loadedCardOrds.filter((ord) => !fields.cardOrds.includes(ord))
      : [];
    if (!force && removedOrds.length > 0) {
      const names = removedOrds.map((ord) => `Cloze ${ord}`).join(', ');
      const message =
        removedOrds.length === 1
          ? `Saving will delete the card ${names} and its review history. Continue?`
          : `Saving will delete the cards ${names} and their review history. Continue?`;
      if (!confirm(message)) return;
    }

    const payload = JSON.stringify({
      noteId: editNote.id,
      mod: editNote.mod,
      dialogId: window.__EDITOR_DIALOG_ID__,
      pgnData: fields.pgn,
      clozeField: fields.clozeField,
      removedOrds,
      force,
    });

    // On success the addon closes this window. 'conflict' means the note was changed in Anki
    // after the editor opened it.
    (window as any).pycmd(`chessRs:updateNote:${payload}`, (result: unknown) => {
      if (result !== 'conflict') return;
      if (confirm('This note was changed in Anki after the editor opened. Overwrite those changes?')) {
        saveExistingNote(fields, true);
      }
    });
  }
</script>

<div class="export-panel">
  {#if editNote}
    <!-- Editing an existing note: its deck and note type can't be changed here -->
    <div class="locked-field" title="Deck of the note being edited">
      <span class="locked-label">Deck</span>
      <span class="locked-value">{editNote.deck}</span>
    </div>
    <div class="locked-field" title="Note type of the note being edited">
      <span class="locked-label">Note</span>
      <span class="locked-value">{editNote.noteType}</span>
    </div>
  {:else}
    <CustomInputs
      type="select"
      label="Deck"
      value={selectedDeckIdx}
      onChange={(val) => (selectedDeckIdx = val)}
      options={deckOptions}
    />
    <CustomInputs
      type="select"
      label="Note"
      value={selectedNoteIdx}
      onChange={(val) => (selectedNoteIdx = val)}
      options={noteOptions}
    />
  {/if}
  <button
    class="add-btn"
    disabled={flashcardCount === 0 || blankCardCount > 0}
    title={flashcardCount === 0
      ? 'Mark a chapter as a flashcard first'
      : blankCardCount > 0
        ? blankCardCount > 1
          ? `${blankCardCount} cards are blank: add moves, or make them engine cards`
          : flashcardCount > 1
            ? 'A card is blank: add moves, or make it an engine card'
            : 'The card is blank: add moves, or make it an engine card'
        : editNote
          ? 'Save changes to this note'
          : flashcardCount > 1
            ? `Create ${flashcardCount} cards`
            : 'Create card'}
    onclick={handleCreateCard}
  >
    {#if editNote}
      <IconSave /> Save
    {:else}
      <IconAdd /> Add
    {/if}
  </button>
</div>

<style lang="scss">
  /* Deck and Note stacked on the left, Add spanning both rows on the right */
  .export-panel {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    /* Equal rows: both dropdowns get the same height whatever their option text needs */
    grid-auto-rows: 1fr;
    gap: 5px;

    :global(.custom-input-container) {
      grid-column: 1;
      align-items: stretch;
    }

    .locked-field {
      grid-column: 1;
      display: flex;
      align-items: stretch;
      min-width: 0;
      border: var(--border-thin);
      border-radius: 4px;
      font-size: 0.85rem;
      color: var(--text-muted);
    }

    .locked-label {
      box-sizing: border-box;
      min-width: 2.75rem;
      padding: 0.3rem 0.5rem;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.75rem;
      font-weight: 500;
      border-right: var(--border-thin);
      white-space: nowrap;
    }

    .locked-value {
      padding: 0.3rem 0.5rem;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Same label width so the two dropdowns line up */
    :global(.sel-label) {
      box-sizing: border-box;
      min-width: 2.75rem;
      justify-content: center;
    }
  }

  .add-btn {
    all: unset;
    grid-column: 2;
    grid-row: 1 / span 2;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    padding: 0 0.6rem;
    border: var(--border-thin);
    border-radius: 4px;
    background: var(--surface-primary);
    color: var(--text-primary);
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
    transition:
      background 0.2s,
      color 0.2s;

    &:hover:not(:disabled) {
      background: var(--surface-interactive-hover);
      color: var(--surface-primary);
    }

    &:focus-visible {
      outline: 1px solid blue;
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    /* Outrank Anki's webview.css button[disabled]:hover, which recolours the background
       and bottom border */
    &:disabled:hover {
      background: var(--surface-primary);
      border: var(--border-thin);
    }
  }
</style>
