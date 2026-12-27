<!-- What the PGN editor offers in the move list of a chapter with no moves -->
<script lang="ts">
  import type { Color, Piece, Role } from '@lichess-org/chessground/types';
  import type { GameStore } from '$stores/gameStore.svelte';

  import { getContext } from 'svelte';
  import IconRobot from '~icons/material-symbols/robot-2';
  import IconBoard from '~icons/material-symbols/grid-on';
  import IconMove from '~icons/material-symbols/pan-tool';
  import IconErase from '~icons/material-symbols/delete';
  import { spriteSheetImages } from '$utils/toolkit/importAssets';
  import { enginePositionProblem, illegalReason } from '$features/chessJs/positions';

  const gameStore = getContext<GameStore>('GAME_STORE');

  const editor = $derived(gameStore.boardEditor);
  const sprite = $derived(spriteSheetImages[gameStore.getUserConfig.pieceTheme || 'merida']);
  const engineProblem = $derived(enginePositionProblem(gameStore.startFen));
  const illegal = $derived(editor ? illegalReason(editor.fen) : null);
  const engineLost = $derived(
    editor && gameStore.isEngineCard && !illegal ? enginePositionProblem(editor.fen) : null,
  );

  const COLORS: Color[] = ['white', 'black'];
  const ROLES: Role[] = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
  const CASTLING = [
    { right: 'K', label: 'White O-O' },
    { right: 'Q', label: 'White O-O-O' },
    { right: 'k', label: 'Black O-O' },
    { right: 'q', label: 'Black O-O-O' },
  ];

  const isTool = (piece: Piece) => {
    const tool = editor?.tool;
    return typeof tool === 'object' && tool.role === piece.role && tool.color === piece.color;
  };

  // The piece and erase tools draw on the board itself
  $effect(() => {
    const board = gameStore.cg?.state.dom.elements.wrap;
    if (editor && board) return editor.attach(board);
  });

  const toolHint = $derived.by(() => {
    if (!editor) return '';
    if (editor.tool === 'move') return 'Drag pieces around the board, or off it to remove them.';
    if (editor.tool === 'erase') return 'Click pieces to remove them.';
    return `Click squares to place a ${editor.tool.color} ${editor.tool.role}.`;
  });

  // The selected piece (or eraser) follows the cursor over the board
  let ghost = $state<{ x: number; y: number; size: number } | null>(null);
  function trackGhost(e: PointerEvent) {
    const board = gameStore.cg?.state.dom.bounds();
    const overBoard =
      board &&
      e.clientX >= board.left &&
      e.clientX <= board.right &&
      e.clientY >= board.top &&
      e.clientY <= board.bottom;
    // With a button down the piece is being drawn already; a touch has no cursor
    const show = editor && editor.tool !== 'move' && overBoard && !e.buttons && e.pointerType !== 'touch';
    ghost = show ? { x: e.clientX, y: e.clientY, size: board.width / 8 } : null;
  }

  function handleFen(e: Event & { currentTarget: HTMLInputElement }) {
    if (!editor) return;
    const input = e.currentTarget;
    const ok = editor.load(input.value);
    input.setCustomValidity(ok ? '' : 'That FEN is not a valid position.');
    input.reportValidity();
  }
</script>

<svelte:window onpointermove={trackGhost} />

<!-- board-setup resizes the board, see App.svelte -->
<div class="empty-chapter" class:board-setup={editor}>
  {#if editor}
    <div class="palette" style:--theme-sprite="url('{sprite}')">
      {#each COLORS as color (color)}
        {#each ROLES as role (role)}
          <button
            class="tool"
            class:selected={isTool({ role, color })}
            title={`${color} ${role}: click squares to place it`}
            aria-label={`${color} ${role}`}
            aria-pressed={isTool({ role, color })}
            onclick={() => (editor.tool = { role, color })}
          >
            <span class="piece {color} {role}"></span>
          </button>
        {/each}
      {/each}
    </div>
    <div class="row">
      <button
        class="btn"
        class:selected={editor.tool === 'move'}
        aria-pressed={editor.tool === 'move'}
        title="Drag pieces around the board, or off it to remove them"
        onclick={() => (editor.tool = 'move')}
      >
        <IconMove /> Move
      </button>
      <button
        class="btn"
        class:selected={editor.tool === 'erase'}
        aria-pressed={editor.tool === 'erase'}
        title="Click pieces to remove them (right click does this with any tool)"
        onclick={() => (editor.tool = 'erase')}
      >
        <IconErase /> Erase
      </button>
      <button class="btn" onclick={() => editor.setStart()}>Start position</button>
      <button class="btn" onclick={() => editor.clear()}>Clear board</button>
    </div>
    <p class="note" aria-live="polite">{toolHint}</p>
    <div class="row">
      <button class="btn" class:selected={editor.turn === 'w'} aria-pressed={editor.turn === 'w'} onclick={() => editor.setTurn('w')}>
        White to move
      </button>
      <button class="btn" class:selected={editor.turn === 'b'} aria-pressed={editor.turn === 'b'} onclick={() => editor.setTurn('b')}>
        Black to move
      </button>
    </div>
    <div class="castling">
      {#each CASTLING as { right, label } (right)}
        {@const possible = editor.possibleCastling.includes(right)}
        <label class:disabled={!possible} title={possible ? undefined : 'The king and rook must be on their starting squares'}>
          <input
            type="checkbox"
            disabled={!possible}
            checked={editor.castling.includes(right)}
            onchange={() => editor.toggleCastling(right)}
          />
          {label}
        </label>
      {/each}
    </div>
    <input
      class="fen"
      type="text"
      aria-label="FEN"
      title="The position as a FEN. Paste one here to load it"
      spellcheck="false"
      value={editor.fen}
      oninput={(e) => e.currentTarget.setCustomValidity('')}
      onchange={handleFen}
    />
    {#if illegal}
      <p class="note warning">
        {illegal.replace(/^Invalid FEN: /, 'Illegal position: ')}. It can only be a context chapter, not a flashcard.
      </p>
    {:else if engineLost}
      <p class="note warning">{engineLost} This will stop being an engine card.</p>
    {/if}
    <div class="row">
      <button class="btn primary" onclick={() => gameStore.finishBoardEdit(true)}>Done</button>
      <button class="btn" onclick={() => gameStore.finishBoardEdit(false)}>Cancel</button>
    </div>
    {#if ghost && editor.tool !== 'move'}
      <div
        class="ghost"
        style:left="{ghost.x}px"
        style:top="{ghost.y}px"
        style:width="{ghost.size}px"
        style:--theme-sprite="url('{sprite}')"
      >
        {#if editor.tool === 'erase'}
          <IconErase />
        {:else}
          <span class="piece {editor.tool.color} {editor.tool.role}"></span>
        {/if}
      </div>
    {/if}
  {:else}
    <button
      class="btn"
      class:selected={gameStore.isEngineCard}
      aria-pressed={gameStore.isEngineCard}
      disabled={!!engineProblem}
      title={engineProblem ?? 'Play this position out against the engine in review'}
      onclick={() => gameStore.setEngineCard(!gameStore.isEngineCard)}
    >
      <IconRobot /> Engine card{gameStore.isEngineCard ? ': on' : ''}
    </button>
    <button class="btn" onclick={() => gameStore.startBoardEdit()}>
      <IconBoard /> Edit board
    </button>
    <p class="note">
      {#if engineProblem}
        {engineProblem}
      {:else if gameStore.isEngineCard}
        You play this position against the engine in review, so moves can't be added here.
      {:else}
        Play a move on the board to start the move list.
      {/if}
    </p>
  {/if}
</div>

<style lang="scss">
  .empty-chapter {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-sizing: border-box;
    width: 100%;
    max-width: 440px;
    margin: 0 auto;
    padding: 10px;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;

    .btn {
      flex: 1 1 auto;
    }
  }

  .btn,
  .tool {
    @include unselectable;
    margin: 0;
    border: var(--border-thin);
    border-radius: var(--border-radius-global);
    background: var(--surface-secondary);
    color: var(--text-primary);
    cursor: pointer;

    &:hover:not(:disabled) {
      filter: brightness(1.15);
    }
    &.selected {
      outline: 3px solid var(--status-perfect);
      outline-offset: -1px;
      background: color-mix(in srgb, var(--status-perfect) 35%, var(--surface-secondary));
    }
    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
  }

  .btn {
    @include flex-center;
    gap: 6px;
    padding: 6px 10px;
    font: inherit;
    font-size: 0.85em;

    &.primary {
      font-weight: 700;
    }
  }

  .palette {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
  }

  .tool {
    padding: 2px;
    /* Mid grey, so both colours of piece stand out in either theme */
    background: #8a94a0;

    &.selected {
      background: var(--status-perfect);
    }
  }

  .ghost {
    @include flex-center;
    position: fixed;
    z-index: 1000;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    pointer-events: none;
    opacity: 0.6;
    color: var(--status-fail);
    font-size: 1.8em;

    .piece {
      width: 100%;
    }
  }

  .piece {
    display: block;
    aspect-ratio: 1;
    background-image: var(--theme-sprite);
    background-size: 600% 200%;

    &.white  { background-position-y: 0%; }
    &.black  { background-position-y: 100%; }
    &.king   { background-position-x: 0%; }
    &.queen  { background-position-x: 20%; }
    &.rook   { background-position-x: 40%; }
    &.bishop { background-position-x: 60%; }
    &.knight { background-position-x: 80%; }
    &.pawn   { background-position-x: 100%; }
  }

  .castling {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    font-size: 0.85em;

    label {
      display: flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;

      &.disabled {
        opacity: 0.5;
        cursor: default;
      }
    }
  }

  .fen {
    width: 100%;
    box-sizing: border-box;
    padding: 6px;
    border: var(--border-thin);
    border-radius: var(--border-radius-global);
    background: var(--surface-secondary);
    color: var(--text-primary);
    font-family: monospace;
    font-size: 0.8em;
  }

  .note {
    margin: 0;
    font-size: 0.8em;
    color: var(--text-muted);

    &.warning {
      color: var(--status-inac);
    }
  }
</style>
