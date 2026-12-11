<script lang="ts">
  import GameThumbnail from './GameThumbnail.svelte';
  import IconClose from '~icons/material-symbols/close-sharp';
  import { Chess } from 'chess.js';
  import { getPgnTagValue } from '$features/pgn/pgnParsing';
  import lichessEcoDictionary from '$assets/lichess_ECO_Dictionary.json';

  let { onClose }: { onClose: () => void } = $props();

  let username = $state(window.__LAST_IMPORT__?.user || '');
  let platform = $state<'lichess' | 'chesscom'>(window.__LAST_IMPORT__?.platform || 'lichess');

  // Safely handle both array and string states
  const rawGames = window.__LAST_IMPORT__?.games;
  const cachedGames = Array.isArray(rawGames)
    ? rawGames
    : typeof rawGames === 'string'
      ? JSON.parse(rawGames)
      : [];

  let games = $state<any[]>(cachedGames);
  let loading = $state(false);
  let error = $state('');

  async function fetchGames() {
    if (!username.trim()) return;
    loading = true;
    error = '';

    const chess = new Chess();
    games = [];

    // Helper function to parse PGN
    const extractBoardState = (pgnString: string) => {
      try {
        chess.loadPgn(pgnString);
        const history = chess.history({ verbose: true });
        const lastMoveData = history.at(-1);
        return {
          fen: chess.fen(),
          lastMove: lastMoveData ? [lastMoveData.from, lastMoveData.to] : [],
        };
      } catch {
        return { fen: 'start', lastMove: [] }; // Fallback
      }
    };

    try {
      if (platform === 'lichess') {
        const res = await fetch(
          `https://lichess.org/api/games/user/${username}?max=15&pgnInJson=true`,
          {
            headers: { Accept: 'application/x-ndjson' },
          },
        );
        if (!res.ok) throw new Error('Failed to fetch Lichess games');
        const text = await res.text();
        games = text
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const data = JSON.parse(line);
            const pgn = data.pgn;
            const state = extractBoardState(pgn);

            return {
              id: data.id,
              title: `${data.players.white.user?.name || 'Anonymous'} vs ${data.players.black.user?.name || 'Anonymous'}`,
              pgn: pgn,
              fen: state.fen,
              lastMove: state.lastMove,
              result: getGameResult(pgn, username),
              opening: getOpeningName(pgn),
              date: getFormattedDate(pgn),
            };
          });
      } else {
        const res = await fetch(`https://api.chess.com/pub/player/${username}/games/archives`);
        if (!res.ok) throw new Error('Failed to fetch Chess.com archives');
        const { archives } = await res.json();

        let collected = [];
        for (let i = archives.length - 1; i >= 0 && collected.length < 15; i--) {
          const mRes = await fetch(archives[i]);
          const { games: monthGames } = await mRes.json();
          collected.push(...monthGames.reverse());
        }

        games = collected.slice(0, 15).map((g) => {
          const pgn = g.pgn;
          const state = extractBoardState(pgn);

          return {
            id: g.url,
            title: `${g.white.username} vs ${g.black.username}`,
            pgn: pgn,
            fen: state.fen,
            lastMove: state.lastMove,
            result: getGameResult(pgn, username),
            opening: getOpeningName(pgn),
            date: getFormattedDate(pgn),
          };
        });
      }
    } catch (err: any) {
      error = err.message || 'An error occurred';
    } finally {
      loading = false;
      if (typeof pycmd !== 'undefined') {
        pycmd(
          `chessRs:saveImportTargets:${JSON.stringify({ user: username, platform: platform, games: games })}`,
        );
      }
    }
  }

  // getPgnTagValue may coerce "true"/"false" to booleans; these fields always want text
  function tagText(pgn: string, tag: string): string {
    const value = getPgnTagValue(pgn, tag);
    return value == null ? '' : String(value);
  }

  function getGameResult(pgn: string, targetUsername: string) {
    const white = tagText(pgn, 'White').toLowerCase();
    const result = tagText(pgn, 'Result');

    const isWhite = white === targetUsername.toLowerCase();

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

  function loadGame(pgn: string) {
    if ((window as any).updateRawPgn) {
      (window as any).updateRawPgn(pgn);
    }
    onClose();
  }
</script>

<div class="modal-backdrop" onclick={onClose} role="presentation">
  <!-- svelte-ignore a11y_click_events_have_key_events (only stops clicks reaching the backdrop) -->
  <div
    class="modal-content"
    onclick={(e) => e.stopPropagation()}
    role="dialog"
    aria-modal="true"
    aria-label="Import Game"
    tabindex="-1"
  >
    <div class="header">
      <h3>Import Game</h3>
      <button class="close-btn" onclick={onClose}><IconClose /></button>
    </div>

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

    {#if error}
      <div class="error">{error}</div>
    {/if}

    <div class="game-list">
      {#each games as game}
        <button class="game-item" onclick={() => loadGame(game.pgn)}>
          <GameThumbnail fen={game.fen} lastMove={game.lastMove} />
          <div class="game-details">
            <span class="game-title">{game.title}</span>
            <span class="game-date">{game.date}</span>
            <span class="game-meta">
              <span class="result-{game.result.toLowerCase()}">{game.result}</span> • {game.opening}
            </span>
          </div>
        </button>
      {/each}
      {#if !loading && games.length === 0 && !error}
        <div class="empty">No games to display.</div>
      {/if}
    </div>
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
    width: auto;
    max-width: 90vw;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    box-shadow: var(--shadow-strong);
  }

  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;

    h3 {
      margin: 0;
    }

    .close-btn {
      background: transparent;
      border: none;
      color: var(--text-primary);
      cursor: pointer;
      font-size: 1.2rem;
    }
  }

  .controls {
    display: flex;
    gap: 0.5rem;

    input,
    select {
      all: unset;
      background: var(--surface-secondary);
      color: var(--text-primary);
      border: var(--border-thin);
      padding: 0.5rem;
      border-radius: var(--border-radius-global);
    }

    select {
      cursor: pointer;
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

      &:hover:not(:disabled) {
        background: var(--surface-interactive-hover);
        color: var(--surface-primary);
      }
      &:disabled {
        opacity: 0.5;
      }
    }
  }

  .game-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    max-height: 700px;
    overflow-y: auto;

    .game-title {
      font-weight: bold;
    }

    .game-date {
      font-style: italic;
    }

    .game-details {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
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
      background: var(--surface-secondary);
      color: var(--text-primary);
      border: var(--border-thin);
      padding: 0.5rem;
      border-radius: var(--border-radius-global);
      cursor: pointer;

      /* New layout styles for the thumbnail */
      display: flex;
      align-items: center;
      gap: 1rem;
      text-align: left;

      &:hover {
        color: var(--surface-primary);
        background: var(--surface-interactive-hover);
      }
    }

    .empty,
    .error {
      text-align: center;
      padding: 1rem;
    }

    .error {
      color: var(--status-fail);
    }
  }
</style>
