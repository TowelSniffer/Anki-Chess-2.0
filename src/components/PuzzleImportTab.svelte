<script lang="ts">
  import { getContext } from 'svelte';
  import GameThumbnail from './GameThumbnail.svelte';
  import type { GameStore } from '$stores/gameStore.svelte';
  import { buildNoteFields, FLASHCARD_SECTION } from '$features/pgn/pgnMulti';
  import lichessOpenings from '$assets/lichess_openings.json';
  import {
    PUZZLE_THEMES,
    PUZZLE_DIFFICULTIES,
    buildPuzzlePgn,
    fetchPuzzle,
    fetchPuzzleActivity,
    fetchPuzzleBatch,
    openingAngle,
    parsePuzzleIds,
    puzzleCardId,
    puzzlePosition,
    themeName,
    type LichessPuzzle,
    type PuzzleDifficulty,
  } from '$features/import/lichessPuzzles';

  /**
   * Puzzles tab of the import window: Lichess puzzles by theme, by opening, by id, or from the
   * user's own history. The selected puzzles either load into the editor as chapters, or become
   * one note each straight away.
   */

  let {
    token,
    saved,
    onLoad,
    onSave,
  }: {
    token: string;
    /** This tab's part of the import window's saved state */
    saved: Record<string, any>;
    /** Loads a PGN into the editor (the parent decides replace vs add); section is where
     *  added chapters go */
    onLoad: (pgn: string, section?: string) => void;
    onSave: (state: Record<string, unknown>) => void;
  } = $props();

  const gameStore = getContext<GameStore>('GAME_STORE');

  interface Row {
    id: string;
    rating?: number;
    themes: string[];
    fen: string;
    lastMove: string[];
    /** Set once the puzzle's game is known (history entries arrive without it) */
    full?: LichessPuzzle;
    partial: LichessPuzzle['puzzle'];
    win?: boolean;
    date?: number;
    selected: boolean;
    /** Cards in the collection already made from this puzzle */
    existing: number;
  }

  type Source = 'theme' | 'opening' | 'ids' | 'history';

  // svelte-ignore state_referenced_locally
  let source = $state<Source>(saved.source ?? 'theme');
  // svelte-ignore state_referenced_locally
  let theme = $state<string>(saved.theme ?? 'mix');
  // svelte-ignore state_referenced_locally
  let opening = $state<string>(saved.opening ?? '');
  // svelte-ignore state_referenced_locally
  let count = $state<number>(saved.count ?? 15);
  // svelte-ignore state_referenced_locally
  let difficulty = $state<PuzzleDifficulty>(saved.difficulty ?? 'normal');
  let idsText = $state('');
  // svelte-ignore state_referenced_locally
  let historyMax = $state<number>(saved.historyMax ?? 100);
  // svelte-ignore state_referenced_locally
  let failedOnly = $state<boolean>(saved.failedOnly ?? false);
  let historyTheme = $state('any');

  let rows = $state<Row[]>([]);
  let loading = $state(false);
  let status = $state('');
  let error = $state('');

  // Opening families ("Sicilian Defense"), as suggestions; any Lichess opening name can be typed
  const openingFamilies = [
    ...new Set(
      Object.values(lichessOpenings as Record<string, { name?: string } | undefined>)
        .map((o) => o?.name?.split(':')[0].trim())
        .filter((name): name is string => !!name),
    ),
  ].sort();

  // --- Where "Create cards" puts the notes ---
  const w = window as any;
  const decks: string[] = w.__ANKI_DECKS__ || [];
  const validNoteTypes: string[] = w.__ANKI_NOTE_TYPES__ || [];
  const models: { name: string; isCloze?: boolean; hasPgn?: boolean }[] = (
    w.__ANKI_MODELS_INFO__ || []
  ).filter((m: any) => validNoteTypes.includes(m.name) || m.hasPgn);
  const modelConfigs: { modelName: string; cards: { config?: { flipPgn?: boolean } }[] }[] =
    w.__CHESS_MODEL_CONFIGS__ || [];

  // svelte-ignore state_referenced_locally
  let deck = $state<string>(decks.includes(saved.deck) ? saved.deck : (w.__LAST_DECK__ || decks[0] || ''));
  // svelte-ignore state_referenced_locally
  let noteType = $state<string>(
    models.some((m) => m.name === saved.noteType) ? saved.noteType : (w.__LAST_NOTE__ || models[0]?.name || ''),
  );
  const model = $derived(models.find((m) => m.name === noteType));

  // A card on a Flip PGN note type plays its first move for the user, so the puzzle has to
  // start with the opponent's move. Follows the chosen note type; can be overridden.
  const noteTypeFlips = (name: string) =>
    !!modelConfigs.find((m) => m.modelName === name)?.cards[0]?.config?.flipPgn;
  // svelte-ignore state_referenced_locally
  let leadIn = $state(noteTypeFlips(noteType));
  // svelte-ignore state_referenced_locally
  let lastNoteType = noteType;
  $effect(() => {
    if (noteType !== lastNoteType) {
      lastNoteType = noteType;
      leadIn = noteTypeFlips(noteType);
    }
  });

  const shown = $derived(
    rows.filter(
      (r) =>
        source !== 'history' ||
        ((!failedOnly || r.win === false) && (historyTheme === 'any' || r.themes.includes(historyTheme))),
    ),
  );
  const selected = $derived(shown.filter((r) => r.selected));
  const historyThemes = $derived([...new Set(rows.flatMap((r) => r.themes))].sort());

  function save() {
    onSave({ source, theme, opening, count, difficulty, historyMax, failedOnly, deck, noteType });
  }

  function toRow(puzzle: LichessPuzzle['puzzle'], full?: LichessPuzzle, win?: boolean, date?: number): Row {
    return {
      id: puzzle.id,
      rating: puzzle.rating,
      themes: puzzle.themes ?? [],
      ...puzzlePosition(full ?? { puzzle }),
      full,
      partial: puzzle,
      win,
      date,
      selected: true,
      existing: 0,
    };
  }

  /** Asks the add-on which puzzles already have cards; those start unticked */
  function markExisting() {
    if (typeof pycmd === 'undefined' || rows.length === 0) return;
    w.receiveCardCounts = (counts: Record<string, number>) => {
      rows = rows.map((r) => {
        const existing = counts[puzzleCardId(r.id)] ?? 0;
        return existing > 0 ? { ...r, existing, selected: false } : r;
      });
    };
    pycmd(`chessRs:checkExistingCards:${JSON.stringify(rows.map((r) => puzzleCardId(r.id)))}`);
  }

  async function fetchPuzzles() {
    if (loading) return;
    loading = true;
    error = '';
    status = '';
    rows = [];
    save();

    try {
      if (source === 'theme' || source === 'opening') {
        const angle = source === 'theme' ? theme : openingAngle(opening);
        if (!angle) throw new Error('Enter an opening name, e.g. Sicilian Defense.');
        const puzzles = await fetchPuzzleBatch(angle, count, difficulty, token);
        rows = puzzles.map((p) => toRow(p.puzzle, p));
        if (rows.length === 0) error = 'Lichess returned no puzzles for that.';
      } else if (source === 'ids') {
        const ids = parsePuzzleIds(idsText);
        if (ids.length === 0) throw new Error('Paste puzzle links (lichess.org/training/...) or ids.');
        for (const [i, id] of ids.entries()) {
          status = `Fetching puzzle ${i + 1} of ${ids.length}...`;
          const p = await fetchPuzzle(id, token);
          rows = [...rows, toRow(p.puzzle, p)];
        }
      } else {
        if (!token.trim()) throw new Error('Your puzzle history needs a Lichess token (below).');
        status = 'Reading your puzzle history...';
        const entries = await fetchPuzzleActivity(historyMax, token);
        rows = entries.map((e) => toRow(e.puzzle, undefined, e.win, e.date));
        if (rows.length === 0) error = 'No puzzles in your history yet.';
      }
      markExisting();
    } catch (err: any) {
      error = err.message || 'An error occurred';
    } finally {
      status = '';
      loading = false;
    }
  }

  /**
   * The selected puzzles as PGNs. History entries come without their game, which the lead-in
   * move needs, so those are fetched one by one first.
   */
  async function selectedPgns(extraTags: Record<string, string> = {}) {
    const result: { row: Row; pgn: string }[] = [];
    const picked = selected;
    for (const [i, row] of picked.entries()) {
      let full = row.full;
      if (!full && leadIn) {
        status = `Fetching puzzle ${i + 1} of ${picked.length}...`;
        full = await fetchPuzzle(row.id, token);
        await new Promise((resolve) => setTimeout(resolve, 250)); // stay well under the rate limit
      }
      try {
        result.push({ row, pgn: buildPuzzlePgn(full ?? { puzzle: row.partial }, leadIn, extraTags) });
      } catch {
        // A puzzle whose moves can't be read is left out
      }
    }
    return result;
  }

  async function loadIntoEditor() {
    if (loading || selected.length === 0) return;
    loading = true;
    error = '';
    try {
      // On a Cloze note every puzzle is a card; otherwise they arrive as chapters of a study
      const section = gameStore.isClozeNote ? FLASHCARD_SECTION : 'Puzzles';
      const pgns = await selectedPgns({ StudyName: section });
      if (pgns.length === 0) throw new Error('None of the selected puzzles could be read.');
      onLoad(pgns.map((p) => p.pgn).join('\n\n'), gameStore.isClozeNote ? FLASHCARD_SECTION : undefined);
    } catch (err: any) {
      error = err.message || 'An error occurred';
    } finally {
      status = '';
      loading = false;
    }
  }

  async function createCards() {
    if (loading || selected.length === 0 || !deck || !model) return;
    if (typeof pycmd === 'undefined') return;
    loading = true;
    error = '';
    save();
    try {
      const pgns = await selectedPgns({ StudyName: FLASHCARD_SECTION });
      const notes = pgns.flatMap(({ row, pgn }) => {
        const fields = buildNoteFields([{ section: FLASHCARD_SECTION, pgn }], !!model.isCloze);
        if (!fields) return [];
        return [
          {
            pgnData: fields.pgn,
            clozeField: fields.clozeField,
            tags: ['lichess-puzzle', ...row.themes.map((t) => `lichess-puzzle::${t}`)],
          },
        ];
      });
      if (notes.length === 0) throw new Error('None of the selected puzzles could be read.');

      status = `Creating ${notes.length} card${notes.length === 1 ? '' : 's'}...`;
      const payload = JSON.stringify({ deckName: deck, noteTypeName: model.name, notes });
      w.pycmd(`chessRs:createNewCards:${payload}`, (created: unknown) => {
        loading = false;
        status = '';
        if (typeof created !== 'number') {
          error = 'Could not create the cards. Update the AnkiChess add-on and try again.';
          return;
        }
        // The add-on shows how many were made; the created ones are now "already imported"
        const made = new Set(pgns.map((p) => p.row.id));
        rows = rows.map((r) => (made.has(r.id) ? { ...r, existing: r.existing + 1, selected: false } : r));
      });
      return; // loading is cleared by the callback
    } catch (err: any) {
      error = err.message || 'An error occurred';
    }
    status = '';
    loading = false;
  }

  function setAll(value: boolean) {
    const ids = new Set(shown.map((r) => r.id));
    rows = rows.map((r) => (ids.has(r.id) ? { ...r, selected: value } : r));
  }

  const rowDate = (ms?: number) => (ms ? new Date(ms).toLocaleDateString() : '');
</script>

<div class="controls">
  <select bind:value={source}>
    <option value="theme">By theme</option>
    <option value="opening">By opening</option>
    <option value="ids">By link or id</option>
    <option value="history">My history</option>
  </select>

  {#if source === 'theme'}
    <select class="grow" bind:value={theme}>
      {#each PUZZLE_THEMES as [group, themes]}
        <optgroup label={group}>
          {#each themes as [key, name]}
            <option value={key}>{name}</option>
          {/each}
        </optgroup>
      {/each}
    </select>
  {:else if source === 'opening'}
    <input
      class="grow"
      type="text"
      list="puzzle-openings"
      bind:value={opening}
      placeholder="e.g. Sicilian Defense"
      onkeydown={(e) => e.key === 'Enter' && fetchPuzzles()}
    />
    <datalist id="puzzle-openings">
      {#each openingFamilies as name}
        <option value={name}></option>
      {/each}
    </datalist>
  {:else if source === 'ids'}
    <input
      class="grow"
      type="text"
      bind:value={idsText}
      placeholder="lichess.org/training/... links or ids"
      onkeydown={(e) => e.key === 'Enter' && fetchPuzzles()}
    />
  {:else}
    <select class="grow" bind:value={historyMax}>
      {#each [50, 100, 200, 500] as n}
        <option value={n}>Latest {n}</option>
      {/each}
    </select>
  {/if}

  <button onclick={fetchPuzzles} disabled={loading}>{loading ? 'Loading...' : 'Fetch'}</button>
</div>

{#if source === 'theme' || source === 'opening'}
  <div class="row">
    <label
      >Puzzles
      <select bind:value={count}>
        {#each [5, 10, 15, 30, 50] as n}
          <option value={n}>{n}</option>
        {/each}
      </select>
    </label>
    <label
      >Difficulty
      <select bind:value={difficulty}>
        {#each PUZZLE_DIFFICULTIES as d}
          <option value={d}>{d.charAt(0).toUpperCase() + d.slice(1)}</option>
        {/each}
      </select>
    </label>
    <span class="hint">
      {token.trim() ? 'Chosen around your Lichess puzzle rating.' : 'With a token they suit your puzzle rating.'}
    </span>
  </div>
{:else if source === 'history'}
  <div class="row">
    <label class="check"><input type="checkbox" bind:checked={failedOnly} /> Failed only</label>
    <label
      >Theme
      <select bind:value={historyTheme}>
        <option value="any">Any</option>
        {#each historyThemes as key}
          <option value={key}>{themeName(key)}</option>
        {/each}
      </select>
    </label>
  </div>
{/if}

{#if error}
  <div class="error">{error}</div>
{/if}
{#if status}
  <div class="status">{status}</div>
{/if}

{#if rows.length > 0}
  <div class="bar">
    <span class="count">{selected.length} of {shown.length} selected</span>
    <button class="link-btn" onclick={() => setAll(true)}>All</button>
    <button class="link-btn" onclick={() => setAll(false)}>None</button>
  </div>

  <div class="list">
    {#each shown as row (row.id)}
      <label class="item" class:unselected={!row.selected}>
        <input
          type="checkbox"
          checked={row.selected}
          onchange={(e) => {
            const value = e.currentTarget.checked;
            rows = rows.map((r) => (r.id === row.id ? { ...r, selected: value } : r));
          }}
        />
        <GameThumbnail fen={row.fen} lastMove={row.lastMove} />
        <div class="details">
          <span class="title">
            Puzzle {row.id}{row.rating ? ` · ${row.rating}` : ''}
            {#if row.win !== undefined}
              <span class={row.win ? 'won' : 'lost'}>{row.win ? 'Solved' : 'Failed'}</span>
            {/if}
          </span>
          <span class="themes">{row.themes.map(themeName).join(', ')}</span>
          <span class="meta">
            {rowDate(row.date)}
            {#if row.existing > 0}
              <span class="existing">Already imported</span>
            {/if}
          </span>
        </div>
      </label>
    {/each}
  </div>

  <label class="check" title="For note types with Flip PGN on: the card plays the opponent's move, then you solve">
    <input type="checkbox" bind:checked={leadIn} />
    Start with the opponent's move (Flip PGN note types)
  </label>

  <div class="actions">
    <button onclick={loadIntoEditor} disabled={loading || selected.length === 0}>
      Load into editor
    </button>
    <span class="or">or</span>
    <select bind:value={deck} title="Deck for the new cards">
      {#each decks as d}
        <option value={d}>{d}</option>
      {/each}
    </select>
    <select bind:value={noteType} title="Note type for the new cards">
      {#each models as m}
        <option value={m.name}>{m.name}</option>
      {/each}
    </select>
    <button
      class="primary"
      onclick={createCards}
      disabled={loading || selected.length === 0 || !deck || !model}
      title="One note per puzzle, tagged with its themes"
    >
      Create {selected.length} card{selected.length === 1 ? '' : 's'}
    </button>
  </div>
{:else if !loading && !error}
  <div class="empty">
    Pick a theme or an opening, paste puzzle links, or read your own puzzle history.
  </div>
{/if}

<style lang="scss">
  input[type='text'],
  select {
    all: unset;
    box-sizing: border-box;
    background: var(--surface-secondary);
    color: var(--text-primary);
    border: var(--border-thin);
    padding: 0.5rem;
    border-radius: var(--border-radius-global);
    min-width: 0;
  }

  select {
    cursor: pointer;
  }

  button:not(.link-btn) {
    all: unset;
    background: var(--surface-secondary);
    color: var(--text-primary);
    border: var(--border-thin);
    padding: 0.5rem 1rem;
    border-radius: var(--border-radius-global);
    cursor: pointer;
    white-space: nowrap;

    &:hover:not(:disabled) {
      background: var(--surface-interactive-hover);
      color: var(--surface-primary);
    }
    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    &.primary {
      font-weight: 600;
    }
  }

  .controls,
  .actions {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }

  .controls .grow {
    flex: 1;
  }

  .actions {
    flex-wrap: wrap;
    justify-content: flex-end;

    select {
      max-width: 9rem;
      padding: 0.35rem 0.5rem;
      font-size: 0.85rem;
    }

    .or {
      color: var(--text-muted);
      font-size: 0.85rem;
    }
  }

  .row {
    display: flex;
    gap: 0.75rem;
    align-items: end;
    flex-wrap: wrap;

    label:not(.check) {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      font-size: 0.75rem;
      color: var(--text-muted);
    }

    select {
      font-size: 0.85rem;
      padding: 0.35rem 0.5rem;
    }
  }

  .hint,
  .status {
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .check {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.85rem;
  }

  .link-btn {
    all: unset;
    cursor: pointer;
    font-size: 0.85rem;
    color: var(--text-muted);
    text-decoration: underline dotted;

    &:hover {
      color: var(--text-primary);
    }
  }

  .bar {
    display: flex;
    gap: 0.75rem;
    align-items: baseline;

    .count {
      flex: 1;
      font-size: 0.85rem;
      color: var(--text-muted);
    }
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-height: 0;
    max-height: 480px;
    overflow-y: auto;
  }

  .item {
    box-sizing: border-box;
    background: var(--surface-secondary);
    border: var(--border-thin);
    padding: 0.5rem;
    border-radius: var(--border-radius-global);
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 1rem;

    &.unselected {
      opacity: 0.55;
    }
  }

  .details {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;

    .title {
      font-weight: bold;
    }

    .themes,
    .meta {
      font-size: 0.8rem;
      color: var(--text-muted);
    }

    .won {
      color: var(--status-pass);
    }
    .lost {
      color: var(--status-fail);
    }
    .existing {
      color: var(--status-inac);
      font-weight: 600;
    }
  }

  .empty {
    text-align: center;
    padding: 1rem;
    color: var(--text-muted);
  }

  .error {
    text-align: center;
    padding: 0.5rem;
    color: var(--status-fail);
  }
</style>
