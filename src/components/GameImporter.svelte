<script lang="ts">
  import { getContext, untrack } from 'svelte';
  import GameThumbnail from './GameThumbnail.svelte';
  import PuzzleImportTab from './PuzzleImportTab.svelte';
  import IconClose from '~icons/material-symbols/close-sharp';
  import type { GameStore } from '$stores/gameStore.svelte';
  import { getPgnTagValue, setPgnTag } from '$features/pgn/pgnParsing';
  import { finalPosition, parseMultiPgn, FLASHCARD_SECTION } from '$features/pgn/pgnMulti';
  import lichessEcoDictionary from '$assets/lichess_ECO_Dictionary.json';

  /**
   * Import window of the PGN editor: games (Lichess, Chess.com), Lichess studies and Lichess
   * puzzles. Everything is fetched from the sites' public APIs by this page; a Lichess token
   * is only needed for private studies and the user's own puzzle history.
   */

  let { onClose, sentStudy = null }: { onClose: () => void; sentStudy?: { id: string } | null } =
    $props();

  const gameStore = getContext<GameStore>('GAME_STORE');

  type Platform = 'lichess' | 'chesscom';
  type Speed = 'any' | 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence';
  interface GameFilters {
    max: number;
    speed: Speed;
    color: 'any' | 'white' | 'black';
    opponent: string;
    ratedOnly: boolean;
    skipImported: boolean;
    from: string; // yyyy-mm-dd, '' for no limit
    to: string;
  }
  interface GameRow {
    id: string;
    title: string;
    pgn: string;
    fen: string;
    lastMove: string[];
    result: string;
    opening: string;
    date: string;
  }

  const saved = (window.__LAST_IMPORT__ ?? {}) as Record<string, any>;
  const DEFAULT_FILTERS: GameFilters = {
    max: 15,
    speed: 'any',
    color: 'any',
    opponent: '',
    ratedOnly: false,
    skipImported: false,
    from: '',
    to: '',
  };

  // Editing an existing note: replacing the editor's chapters would drop that note's cards,
  // so imports can only be added to them
  const editingNote = !!window.__EDITOR_NOTE__;

  type Tab = 'games' | 'studies' | 'puzzles';
  let tab = $state<Tab>(['studies', 'puzzles'].includes(saved.tab) ? saved.tab : 'games');
  let puzzleState = $state<Record<string, unknown>>(saved.puzzles ?? {});
  let addToChapters = $state(editingNote);
  let loading = $state(false);
  let error = $state('');

  // --- Games ---
  let username = $state<string>(saved.user || '');
  let platform = $state<Platform>(saved.platform === 'chesscom' ? 'chesscom' : 'lichess');
  let filters = $state<GameFilters>({ ...DEFAULT_FILTERS, ...(saved.filters ?? {}) });
  let showFilters = $state(false);

  // Safely handle both array and string states
  const rawGames = saved.games;
  const cachedGames: GameRow[] = Array.isArray(rawGames)
    ? rawGames
    : typeof rawGames === 'string'
      ? JSON.parse(rawGames)
      : [];
  let games = $state<GameRow[]>(cachedGames);
  /** Ids of listed games that already have cards in the collection */
  let importedGames = $state<string[]>([]);
  /** The already imported game that was clicked once; a second click loads it anyway */
  let confirmGame = $state('');
  const shownGames = $derived(
    filters.skipImported ? games.filter((g) => !importedGames.includes(g.id)) : games,
  );

  const filtersActive = $derived(
    filters.speed !== 'any' ||
      filters.color !== 'any' ||
      !!filters.opponent.trim() ||
      filters.ratedOnly ||
      filters.skipImported ||
      !!filters.from ||
      !!filters.to,
  );

  // --- Studies ---
  let studyQuery = $state<string>(saved.studyQuery || '');
  let token = $state<string>(saved.token || '');
  let tokenUser = $state('');
  let showTokenHelp = $state(false);
  let studies = $state<{ id: string; name: string; updated: string }[]>([]);
  let study = $state<{ id: string; name: string } | null>(null);
  let chapters = $state<
    {
      title: string;
      pgn: string;
      fen: string;
      lastMove: string[];
      selected: boolean;
      /** Already has cards in the collection */
      imported: boolean;
    }[]
  >([]);
  const selectedChapters = $derived(chapters.filter((c) => c.selected));

  // The brackets are percent-encoded: left raw, they can be mangled on the way to the browser
  // and Lichess then opens the page with nothing ticked
  const TOKEN_URL =
    'https://lichess.org/account/oauth/token/create?scopes%5B%5D=study:read&scopes%5B%5D=puzzle:read&description=AnkiChess';

  function saveState() {
    if (typeof pycmd === 'undefined') return;
    pycmd(
      `chessRs:saveImportTargets:${JSON.stringify({
        tab,
        user: username,
        platform,
        filters: $state.snapshot(filters),
        games: $state.snapshot(games).slice(0, 30), // keep the config file small
        studyQuery,
        token,
        puzzles: $state.snapshot(puzzleState),
      })}`,
    );
  }

  // getPgnTagValue may coerce "true"/"false" to booleans; these fields always want text
  function tagText(pgn: string, tag: string): string {
    const value = getPgnTagValue(pgn, tag);
    return value == null ? '' : String(value);
  }

  function gameRow(id: string, title: string, pgn: string): GameRow {
    return {
      id,
      title,
      pgn,
      ...finalPosition(pgn),
      result: getGameResult(pgn, username),
      opening: getOpeningName(pgn),
      date: getFormattedDate(pgn),
    };
  }

  const dayStart = (date: string) => new Date(`${date}T00:00:00`).getTime();
  const dayEnd = (date: string) => new Date(`${date}T23:59:59`).getTime();

  function httpError(res: Response, what: string): Error {
    if (res.status === 429) return new Error('Too many requests: wait a minute and try again.');
    if (res.status === 401) return new Error('Lichess rejected the token. Check it and try again.');
    if (res.status === 404) return new Error(`${what} not found.`);
    return new Error(`${what}: request failed (${res.status}).`);
  }

  // ---------------------------------------------------------------- games

  /** Skipping imported games, how many batches of older games to look through for new ones */
  const MAX_BATCHES = 10;

  async function fetchLichessGames(): Promise<GameRow[]> {
    const rows: GameRow[] = [];
    let before: number | undefined;
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      let page: LichessGame[];
      try {
        page = await fetchLichessPage(before);
      } catch (err) {
        if (rows.length === 0) throw err;
        break; // e.g. too many requests: show the new games found so far
      }
      const imported = filters.skipImported ? await findImportedGames(page.map((g) => g.id)) : [];
      rows.push(
        ...page
          .filter((g) => !imported.includes(g.id))
          .map((g) => gameRow(g.id, `${playerName(g, 'white')} vs ${playerName(g, 'black')}`, g.pgn)),
      );
      // Fewer games than asked for: there are no older ones
      if (!filters.skipImported || rows.length >= filters.max || page.length < filters.max) break;
      before = Math.min(...page.map((g) => g.createdAt)) - 1;
    }
    return rows.slice(0, filters.max);
  }

  interface LichessGame {
    id: string;
    pgn: string;
    createdAt: number;
    players: Record<'white' | 'black', { user?: { name: string } }>;
  }

  const playerName = (game: LichessGame, color: 'white' | 'black') =>
    game.players[color].user?.name || 'Anonymous';

  /** The user's latest games that match the filters, or the latest up to a time (ms) */
  async function fetchLichessPage(before?: number): Promise<LichessGame[]> {
    const params = new URLSearchParams({ max: String(filters.max), pgnInJson: 'true' });
    if (filters.speed !== 'any') params.set('perfType', filters.speed);
    if (filters.color !== 'any') params.set('color', filters.color);
    if (filters.opponent.trim()) params.set('vs', filters.opponent.trim());
    if (filters.ratedOnly) params.set('rated', 'true');
    if (filters.from) params.set('since', String(dayStart(filters.from)));
    const until = before ?? (filters.to ? dayEnd(filters.to) : undefined);
    if (until !== undefined) params.set('until', String(until));

    const res = await fetch(
      `https://lichess.org/api/games/user/${encodeURIComponent(username.trim())}?${params}`,
      { headers: { Accept: 'application/x-ndjson', ...authHeaders() } },
    );
    if (res.status === 404 && !token.trim()) {
      // Lichess can also answer "not found" to downloads without a token: check the user exists
      const user = await fetch(`https://lichess.org/api/user/${encodeURIComponent(username.trim())}`);
      if (user.ok) {
        throw new Error('Lichess refused to send games without a token. Add one (below) and try again.');
      }
    }
    if (!res.ok) throw httpError(res, 'Lichess user');
    const text = await res.text();
    return text
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  async function fetchChesscomGames(): Promise<GameRow[]> {
    const user = username.trim().toLowerCase();
    const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`);
    if (!res.ok) throw httpError(res, 'Chess.com user');
    const { archives } = (await res.json()) as { archives: string[] };

    const from = filters.from ? dayStart(filters.from) : -Infinity;
    const to = filters.to ? dayEnd(filters.to) : Infinity;
    const opponent = filters.opponent.trim().toLowerCase();
    // Chess.com calls correspondence "daily" and has no classical time class
    const timeClass = filters.speed === 'correspondence' ? 'daily' : filters.speed;

    const keep = (g: any) => {
      const time = (g.end_time ?? 0) * 1000;
      if (time < from || time > to) return false;
      if (timeClass !== 'any' && g.time_class !== timeClass) return false;
      if (filters.ratedOnly && !g.rated) return false;
      const white = String(g.white?.username ?? '').toLowerCase();
      const black = String(g.black?.username ?? '').toLowerCase();
      if (filters.color === 'white' && white !== user) return false;
      if (filters.color === 'black' && black !== user) return false;
      if (opponent && white !== opponent && black !== opponent) return false;
      return !!g.pgn;
    };

    // Archives are one per month, oldest first. Walk back from the newest until there are
    // enough games, the months are older than the From date, or 36 months were read.
    const collected: any[] = [];
    let monthsRead = 0;
    for (let i = archives.length - 1; i >= 0 && collected.length < filters.max; i--) {
      const [year, month] = archives[i].split('/').slice(-2).map(Number);
      if (new Date(year, month - 1, 1).getTime() > to) continue; // month after the To date
      if (new Date(year, month, 1).getTime() < from) break; // month ended before the From date
      if (++monthsRead > 36) break;

      const monthRes = await fetch(archives[i]);
      if (!monthRes.ok) throw httpError(monthRes, 'Chess.com games');
      const { games: monthGames } = await monthRes.json();
      const matching = [...monthGames].reverse().filter(keep);
      const imported = filters.skipImported
        ? await findImportedGames(matching.map((g) => g.url))
        : [];
      collected.push(...matching.filter((g) => !imported.includes(g.url)));
    }

    return collected
      .slice(0, filters.max)
      .map((g) => gameRow(g.url, `${g.white.username} vs ${g.black.username}`, g.pgn));
  }

  /**
   * Asks the add-on which games or chapters already have cards. They are found by their link,
   * which the sites put in the PGN, so anything imported before this check existed counts too.
   * links: id -> the end of the link; answers with the ids that have cards
   */
  function findImported(links: Record<string, string>): Promise<string[]> {
    if (typeof pycmd === 'undefined' || Object.keys(links).length === 0) return Promise.resolve([]);
    return new Promise((resolve) => {
      // An older add-on doesn't know the question
      const timeout = setTimeout(() => resolve([]), 5000);
      (window as any).pycmd(`chessRs:findImported:${JSON.stringify(links)}`, (ids: unknown) => {
        clearTimeout(timeout);
        resolve(Array.isArray(ids) ? ids : []);
      });
    });
  }

  /** Only the end of a Lichess link: it has been both lichess.org/<id> and lichess.org/game/<id> */
  const findImportedGames = (ids: string[]) =>
    findImported(Object.fromEntries(ids.map((id) => [id, id.startsWith('http') ? id : `/${id}`])));

  async function markImportedGames() {
    const listed = games;
    const ids = await findImportedGames(listed.map((g) => g.id));
    if (games === listed) importedGames = ids; // unless another list was fetched meanwhile
  }
  markImportedGames(); // the list from last time

  async function fetchGames() {
    if (!username.trim() || loading) return;
    loading = true;
    error = '';
    games = [];
    importedGames = [];
    confirmGame = '';

    try {
      games = platform === 'lichess' ? await fetchLichessGames() : await fetchChesscomGames();
      if (games.length === 0 && filters.skipImported) error = 'No new games found with these filters.';
      markImportedGames();
    } catch (err: any) {
      error = err.message || 'An error occurred';
    } finally {
      loading = false;
      saveState();
    }
  }

  function getGameResult(pgn: string, targetUsername: string) {
    const white = tagText(pgn, 'White').toLowerCase();
    const result = tagText(pgn, 'Result');

    const isWhite = white === targetUsername.trim().toLowerCase();

    if (result === '1/2-1/2') return 'Drew';
    if (isWhite) return result === '1-0' ? 'Won' : 'Lost';
    return result === '0-1' ? 'Won' : 'Lost';
  }

  function getOpeningName(pgn: string) {
    const eco = tagText(pgn, 'ECO');
    const ecoNames = lichessEcoDictionary as Record<string, string | undefined>;
    return (eco && ecoNames[eco]) || 'Unknown Opening';
  }

  function getFormattedDate(pgn: string) {
    const dateTag = tagText(pgn, 'Date');
    if (!dateTag || dateTag.includes('?')) return 'Unknown Date';

    // PGN dates are YYYY.MM.DD. Replace with dashes for standard parsing.
    return new Date(dateTag.replace(/\./g, '-')).toLocaleDateString();
  }

  // ---------------------------------------------------------------- loading into the editor

  /** The section context chapters belong to in the editor (its study name) */
  function contextSection(): string {
    return (
      gameStore.playlistCache.find((x) => x.section && x.section !== FLASHCARD_SECTION)?.section ||
      'Chapters'
    );
  }

  /**
   * Replaces the editor's chapters with a PGN, or adds it to them: as context chapters, or in
   * the given section
   */
  function loadIntoEditor(pgn: string, section?: string) {
    if (addToChapters) {
      const failed = gameStore.addChaptersFromText(pgn, section ?? contextSection());
      if (failed) {
        error = failed;
        return;
      }
    } else if ((window as any).updateRawPgn) {
      (window as any).updateRawPgn(pgn);
    }
    onClose();
  }

  function loadGame(game: GameRow) {
    if (importedGames.includes(game.id) && confirmGame !== game.id) {
      confirmGame = game.id;
      return;
    }
    // As an added chapter the game is named after its players
    const pgn = addToChapters && !tagText(game.pgn, 'ChapterName')
      ? setPgnTag(game.pgn, 'ChapterName', game.title)
      : game.pgn;
    loadIntoEditor(pgn);
  }

  // ---------------------------------------------------------------- studies

  const authHeaders = (): Record<string, string> =>
    token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {};

  /** A study id from a link (lichess.org/study/<id>[/<chapter>]) or a bare 8-character id */
  function studyIdFrom(text: string): { id: string; chapter?: string } | null {
    const link = text.match(/lichess\.org\/study\/([A-Za-z0-9]{8})(?:\/([A-Za-z0-9]{8}))?/);
    if (link) return { id: link[1], chapter: link[2] };
    return null;
  }

  /** Stops a study list that is still arriving, when the user picks one from it */
  let stopListing: (() => void) | null = null;

  async function fetchStudies() {
    const query = studyQuery.trim();
    if (!query || loading) return;
    let stopped = false;
    loading = true;
    error = '';
    studies = [];
    study = null;
    chapters = [];

    try {
      const link = studyIdFrom(query);
      if (link) {
        await openStudy(link.id, '', link.chapter);
      } else {
        // Not a link: list that user's studies
        const res = await fetch(`https://lichess.org/api/study/by/${encodeURIComponent(query)}`, {
          headers: { Accept: 'application/x-ndjson', ...authHeaders() },
        });
        if (!res.ok) throw httpError(res, 'Lichess user');
        // Lichess sends long lists slowly, one study per line: show them as they arrive
        const addLines = (lines: string[]) => {
          const found = lines
            .filter((line) => line.trim())
            .map((line) => {
              const data = JSON.parse(line);
              return {
                id: data.id,
                name: data.name,
                updated: data.updatedAt ? new Date(data.updatedAt).toLocaleDateString() : '',
              };
            });
          if (found.length > 0) studies = [...studies, ...found];
        };
        const reader = res.body!.getReader();
        stopListing = () => {
          stopped = true;
          reader.cancel().catch(() => {});
        };
        const decoder = new TextDecoder();
        let rest = '';
        while (true) {
          const { done, value } = await reader.read();
          if (stopped) return;
          if (done) break;
          const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
          rest = lines.pop() ?? '';
          addLines(lines);
        }
        addLines([rest]);
        if (studies.length === 0) {
          error = token.trim()
            ? 'No studies found for that user.'
            : 'No public studies found for that user. Private studies need a Lichess token (below).';
        }
      }
    } catch (err: any) {
      if (!stopped) error = err.message || 'An error occurred';
    } finally {
      // Picking a study stops the list; loading then belongs to pickStudy
      if (!stopped) {
        loading = false;
        stopListing = null;
      }
      saveState();
    }
  }

  async function openStudy(id: string, name = '', chapter?: string) {
    const path = chapter ? `${id}/${chapter}` : id;
    const res = await fetch(`https://lichess.org/api/study/${path}.pgn?clocks=false`, {
      headers: authHeaders(),
    });
    if (res.status === 404) throw new Error('Study not found.');
    if (res.status === 403) {
      throw new Error(
        "This study can't be imported: it is private, or its owner turned off sharing. Studies you can import show a share icon on their Lichess page." +
          (token.trim() ? '' : ' If you are a member of it, add a Lichess token (below).'),
      );
    }
    if (!res.ok) throw httpError(res, 'Study');

    const items = parseMultiPgn(await res.text());
    if (items.length === 0) throw new Error('That study has no chapters to import.');

    study = { id, name: name || items[0].section || 'Study' };
    chapters = items.map((item, i) => ({
      title: item.title || `Chapter ${i + 1}`,
      pgn: item.pgn,
      fen: item.fen,
      lastMove: item.lastMove,
      selected: true,
      imported: false,
    }));
    markImportedChapters(id);
  }

  /** Chapters that already have cards start unticked */
  async function markImportedChapters(studyId: string) {
    const links: Record<string, string> = {};
    chapters.forEach((c, i) => {
      const path = tagText(c.pgn, 'ChapterURL').match(/\/study\/.+/)?.[0];
      if (path) links[i] = path;
    });
    const ids = await findImported(links);
    if (study?.id !== studyId) return; // another study was opened meanwhile
    chapters = chapters.map((c, i) =>
      ids.includes(String(i)) ? { ...c, imported: true, selected: false } : c,
    );
  }

  async function pickStudy(entry: { id: string; name: string }) {
    if (stopListing) {
      stopListing();
      stopListing = null;
    } else if (loading) return;
    loading = true;
    error = '';
    try {
      await openStudy(entry.id, entry.name);
    } catch (err: any) {
      error = err.message || 'An error occurred';
    } finally {
      loading = false;
    }
  }

  /** Lichess has no API to search studies: the add-on opens the site, with an import button */
  function browseStudies() {
    if (typeof pycmd !== 'undefined') {
      pycmd(`chessRs:browseStudies:${window.__EDITOR_DIALOG_ID__ ?? ''}`);
    } else window.open('https://lichess.org/study', '_blank');
  }

  // A study sent from that window. The link also goes in the box, to fetch it again from there
  $effect(() => {
    if (!sentStudy) return;
    const { id } = sentStudy;
    untrack(() => {
      tab = 'studies';
      study = null;
      chapters = [];
      studyQuery = `https://lichess.org/study/${id}`;
      pickStudy({ id, name: '' }).then(saveState);
    });
  });

  function importChapters() {
    if (selectedChapters.length === 0) return;
    loadIntoEditor(selectedChapters.map((c) => c.pgn.trim()).join('\n\n'));
  }

  function setAllChapters(selected: boolean) {
    chapters = chapters.map((c) => ({ ...c, selected }));
  }

  // ---------------------------------------------------------------- token

  async function checkToken() {
    tokenUser = '';
    error = '';
    saveState();
    if (!token.trim()) return;
    try {
      const res = await fetch('https://lichess.org/api/account', { headers: authHeaders() });
      if (!res.ok) throw httpError(res, 'Token');
      tokenUser = (await res.json()).username ?? '';
    } catch (err: any) {
      error = err.message || 'Could not check the token.';
    }
  }

  function openTokenPage() {
    // The add-on opens it in the system browser, where the user is signed in to Lichess
    if (typeof pycmd !== 'undefined') pycmd(`chessRs:openExternal:${TOKEN_URL}`);
    else window.open(TOKEN_URL, '_blank');
  }
</script>

{#snippet tokenPanel(prompt: string)}
  <button class="link-btn" onclick={() => (showTokenHelp = !showTokenHelp)}>
    {showTokenHelp ? 'Hide token' : token.trim() ? 'Lichess token (set)' : prompt}
  </button>

  {#if showTokenHelp}
    <div class="token-help">
      <p>
        Public studies and puzzles by theme need no token. Your <b>private studies</b> and your
        <b>puzzle history</b> need a personal Lichess token, and Lichess may ask for one to
        download games:
      </p>
      <ol>
        <li>
          <button class="link-btn inline" onclick={openTokenPage}>Open the Lichess token page</button>
          (sign in if asked). Check that these two boxes are ticked, and tick them if not:
          <b>Read private studies and broadcasts</b> (under Studies) and
          <b>Read puzzle activity</b> (under Puzzles). Nothing else is needed.
        </li>
        <li>Press <b>Create</b> at the bottom of that page.</li>
        <li>Copy the token Lichess shows (it starts with <code>lip_</code>; it is shown once).</li>
        <li>Paste it below.</li>
      </ol>
      <p class="hint">
        If the page did not open, go to lichess.org &gt; your profile menu &gt; Preferences &gt; API
        access tokens. The token is stored on this computer only, and you can delete it on that
        same Lichess page at any time.
      </p>
      <div class="controls">
        <input
          type="password"
          bind:value={token}
          placeholder="lip_..."
          onkeydown={(e) => e.key === 'Enter' && checkToken()}
        />
        <button onclick={checkToken}>Save</button>
      </div>
      {#if tokenUser}
        <p class="ok">Token works: signed in as {tokenUser}.</p>
      {/if}
    </div>
  {/if}
{/snippet}

<div class="modal-backdrop" onclick={onClose} role="presentation">
  <!-- svelte-ignore a11y_click_events_have_key_events (only stops clicks reaching the backdrop) -->
  <div
    class="modal-content"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.stopPropagation()}
    role="dialog"
    aria-modal="true"
    aria-label="Import"
    tabindex="-1"
  >
    <div class="header">
      <div class="tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === 'games'}
          class:active={tab === 'games'}
          onclick={() => ((tab = 'games'), (error = ''))}>Games</button
        >
        <button
          role="tab"
          aria-selected={tab === 'studies'}
          class:active={tab === 'studies'}
          onclick={() => ((tab = 'studies'), (error = ''))}>Studies</button
        >
        <button
          role="tab"
          aria-selected={tab === 'puzzles'}
          class:active={tab === 'puzzles'}
          onclick={() => ((tab = 'puzzles'), (error = ''))}>Puzzles</button
        >
      </div>
      <button class="close-btn" onclick={onClose} aria-label="Close"><IconClose /></button>
    </div>

    {#if tab === 'games'}
      <div class="controls">
        <select bind:value={platform}>
          <option value="lichess">Lichess</option>
          <option value="chesscom">Chess.com</option>
        </select>
        <input
          type="text"
          bind:value={username}
          placeholder="Username"
          onkeydown={(e) => e.key === 'Enter' && fetchGames()}
        />
        <button onclick={fetchGames} disabled={loading}>
          {loading ? 'Loading...' : 'Fetch'}
        </button>
      </div>

      <button class="link-btn" onclick={() => (showFilters = !showFilters)}>
        {showFilters ? 'Hide filters' : 'Filters'}{filtersActive ? ' (active)' : ''}
      </button>

      {#if showFilters}
        <div class="filters">
          <label
            >Games
            <select bind:value={filters.max}>
              {#each [15, 30, 50, 100] as n}
                <option value={n}>{n}</option>
              {/each}
            </select>
          </label>
          <label
            >Speed
            <select bind:value={filters.speed}>
              <option value="any">Any</option>
              <option value="bullet">Bullet</option>
              <option value="blitz">Blitz</option>
              <option value="rapid">Rapid</option>
              {#if platform === 'lichess'}
                <option value="classical">Classical</option>
              {/if}
              <option value="correspondence">{platform === 'lichess' ? 'Correspondence' : 'Daily'}</option>
            </select>
          </label>
          <label
            >Played as
            <select bind:value={filters.color}>
              <option value="any">Either</option>
              <option value="white">White</option>
              <option value="black">Black</option>
            </select>
          </label>
          <label
            >Opponent
            <input type="text" bind:value={filters.opponent} placeholder="Any" />
          </label>
          <label
            >From
            <input type="date" bind:value={filters.from} />
          </label>
          <label
            >To
            <input type="date" bind:value={filters.to} />
          </label>
          <label class="check">
            <input type="checkbox" bind:checked={filters.ratedOnly} /> Rated only
          </label>
          <label class="check" title="Leaves out games you already have cards for, and looks further back for new ones">
            <input type="checkbox" bind:checked={filters.skipImported} /> Skip imported
          </label>
          <button class="link-btn" onclick={() => (filters = { ...DEFAULT_FILTERS })}>Reset</button>
        </div>
      {/if}
      {#if platform === 'lichess'}
        {@render tokenPanel('Add a Lichess token')}
      {/if}
    {:else if tab === 'studies'}
      <div class="controls">
        <input
          type="text"
          bind:value={studyQuery}
          placeholder="Lichess study link, or a username to list their studies"
          onkeydown={(e) => e.key === 'Enter' && fetchStudies()}
        />
        <button onclick={fetchStudies} disabled={loading}>
          {loading ? 'Loading...' : 'Fetch'}
        </button>
      </div>

      <button class="link-btn" onclick={browseStudies}>Browse studies on Lichess</button>
      {@render tokenPanel('Private studies: add a Lichess token')}
    {/if}

    {#if tab === 'puzzles'}
      <PuzzleImportTab
        {token}
        saved={puzzleState}
        onLoad={loadIntoEditor}
        onSave={(state) => {
          puzzleState = state;
          saveState();
        }}
      />
      {@render tokenPanel('Puzzle history: add a Lichess token')}
    {/if}

    <label class="check" title={editingNote ? 'You are editing an existing note, so imports are added to its chapters' : ''}>
      <input type="checkbox" bind:checked={addToChapters} disabled={editingNote} />
      Add to the current chapters (instead of replacing them)
    </label>

    {#if error}
      <div class="error">{error}</div>
    {/if}

    {#if tab === 'puzzles'}
      <!-- The Puzzles tab shows its own list -->
    {:else if tab === 'games'}
      <div class="game-list">
        {#each shownGames as game (game.id)}
          {@const imported = importedGames.includes(game.id)}
          <button
            class="game-item"
            class:unselected={imported && confirmGame !== game.id}
            onclick={() => loadGame(game)}
          >
            <GameThumbnail fen={game.fen} lastMove={game.lastMove} />
            <div class="game-details">
              <span class="game-title">{game.title}</span>
              <span class="game-date">{game.date}</span>
              <span class="game-meta">
                <span class="result-{game.result.toLowerCase()}">{game.result}</span> • {game.opening}
              </span>
              {#if imported}
                <span class="imported">
                  Already imported{confirmGame === game.id ? '. Click again to load it anyway' : ''}
                </span>
              {/if}
            </div>
          </button>
        {/each}
        {#if !loading && shownGames.length === 0 && !error}
          <div class="empty">
            {games.length === 0
              ? 'No games to display.'
              : 'All of these games are already imported. Fetch to look for new ones.'}
          </div>
        {/if}
      </div>
    {:else if study}
      <div class="study-bar">
        <span class="game-title" title={study.name}>{study.name}</span>
        <span class="count">{selectedChapters.length} of {chapters.length}</span>
        <button class="link-btn" onclick={() => setAllChapters(true)}>All</button>
        <button class="link-btn" onclick={() => setAllChapters(false)}>None</button>
        {#if studies.length > 0}
          <button class="link-btn" onclick={() => ((study = null), (chapters = []))}>Back</button>
        {/if}
      </div>
      <div class="game-list">
        {#each chapters as chapter, i (i)}
          <label class="game-item" class:unselected={!chapter.selected}>
            <input type="checkbox" bind:checked={chapter.selected} />
            <GameThumbnail fen={chapter.fen} lastMove={chapter.lastMove} />
            <div class="game-details">
              <span class="game-title">{chapter.title}</span>
              {#if chapter.imported}
                <span class="imported">Already imported</span>
              {/if}
            </div>
          </label>
        {/each}
      </div>
      <div class="controls end">
        <button onclick={importChapters} disabled={selectedChapters.length === 0}>
          Import {selectedChapters.length} chapter{selectedChapters.length === 1 ? '' : 's'}
        </button>
      </div>
    {:else}
      <div class="game-list">
        {#each studies as entry (entry.id)}
          <button class="game-item" onclick={() => pickStudy(entry)}>
            <div class="game-details">
              <span class="game-title">{entry.name}</span>
              {#if entry.updated}
                <span class="game-date">Updated {entry.updated}</span>
              {/if}
            </div>
          </button>
        {/each}
        {#if !loading && studies.length === 0 && !error}
          <div class="empty">Browse Lichess for a study, paste a study link, or enter a username.</div>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style lang="scss">
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.6);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 999999;
  }

  .modal-content {
    background: var(--surface-primary);
    color: var(--text-primary);
    border: var(--border-thin);
    border-radius: var(--border-radius-global);
    padding: 1rem;
    width: 560px;
    max-width: 90vw;
    max-height: 90vh;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    box-shadow: var(--shadow-strong);
    outline: none;
  }

  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;

    .close-btn {
      background: transparent;
      border: none;
      color: var(--text-primary);
      cursor: pointer;
      font-size: 1.2rem;
    }
  }

  .tabs {
    display: flex;
    gap: 0.25rem;

    button {
      all: unset;
      padding: 0.35rem 0.9rem;
      border-radius: var(--border-radius-global);
      border: var(--border-thin);
      cursor: pointer;
      font-weight: 600;
      opacity: 0.7;

      &.active {
        opacity: 1;
        background: var(--surface-secondary);
      }

      &:focus-visible {
        outline: 1px solid blue;
      }
    }
  }

  input[type='text'],
  input[type='password'],
  input[type='date'],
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

  .controls {
    display: flex;
    gap: 0.5rem;

    &.end {
      justify-content: flex-end;
    }

    input {
      flex: 1;
    }

    button {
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
    }
  }

  .link-btn {
    all: unset;
    align-self: flex-start;
    cursor: pointer;
    font-size: 0.85rem;
    color: var(--text-muted);
    text-decoration: underline dotted;

    &:hover {
      color: var(--text-primary);
    }

    &.inline {
      color: var(--text-primary);
      font-size: inherit;
    }
  }

  .filters {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
    align-items: end;

    label {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      font-size: 0.75rem;
      color: var(--text-muted);
    }

    input,
    select {
      font-size: 0.85rem;
      padding: 0.35rem 0.5rem;
    }
  }

  .check {
    display: flex;
    flex-direction: row !important;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.85rem;
    color: var(--text-primary);
  }

  .token-help {
    font-size: 0.85rem;
    border: var(--border-thin);
    border-radius: var(--border-radius-global);
    padding: 0.6rem 0.8rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;

    p,
    ol {
      margin: 0;
    }

    ol {
      padding-left: 1.2rem;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }

    .hint {
      color: var(--text-muted);
      font-size: 0.8rem;
    }

    .ok {
      color: var(--status-pass);
    }
  }

  .study-bar {
    display: flex;
    align-items: baseline;
    gap: 0.75rem;

    .game-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .count {
      font-size: 0.85rem;
      color: var(--text-muted);
      white-space: nowrap;
    }

    .link-btn {
      align-self: auto;
    }
  }

  .game-title {
    font-weight: bold;
  }

  .game-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-height: 0;
    max-height: 700px;
    overflow-y: auto;

    .game-date {
      font-style: italic;
    }

    .game-details {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      min-width: 0;
    }

    .imported {
      color: var(--status-inac);
      font-size: 0.8rem;
      font-weight: 600;
    }
    /* The hovered row is light, where yellow can't be read */
    .game-item:hover .imported {
      color: inherit;
    }
    .result-won {
      color: var(--status-pass);
      font-weight: bold;
    }
    .result-lost {
      color: var(--status-fail);
      font-weight: bold;
    }
    .result-drew {
      color: var(--status-inac);
      font-weight: bold;
    }

    .game-item {
      all: unset;
      box-sizing: border-box;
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

      &:hover {
        color: var(--surface-primary);
        background: var(--surface-interactive-hover);
      }

      &.unselected {
        opacity: 0.55;
      }
    }

    .empty {
      text-align: center;
      padding: 1rem;
      color: var(--text-muted);
    }
  }

  .error {
    text-align: center;
    padding: 0.5rem;
    color: var(--status-fail);
  }
</style>
