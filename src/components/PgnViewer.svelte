<script module lang="ts">
  import type { GameStore } from '$stores/gameStore.svelte';
  import type { PgnPath, CustomPgnMove } from '$Types/ChessStructs';

  import { getContext } from 'svelte';

  import IconArrowUp from '~icons/material-symbols/keyboard-arrow-up';
  import IconDelete from '~icons/material-symbols/delete';
  import IconAdd from '~icons/material-symbols/add';
  import IconUpgrade from '~icons/material-symbols/upgrade';
  import IconEdit from '~icons/material-symbols/edit';
  import IconInfo from '~icons/material-symbols/info-i';
  import IconSwords from '~icons/material-symbols/swords';

  import PgnViewer from './PgnViewer.svelte';
  import EmptyChapterTools from './EmptyChapterTools.svelte';
  import NagEditorPopup from './uiUtility/NagEditorPopup.svelte';
  import TagEditorPopup from './uiUtility/TagEditorPopup.svelte';
  import lichessOpenings from '$assets/lichess_openings.json';

  // Keyed by board FEN; typed as a record so it can be looked up with any FEN string
  type OpeningEntry = (typeof lichessOpenings)[keyof typeof lichessOpenings];
  const lichessBook = lichessOpenings as Record<string, OpeningEntry | undefined>;

  import { clickOutside } from '$utils/toolkit/clickOutside';
  import { openLink } from '$utils/toolkit/ankiTools';
  import { focusEditable } from '$utils/toolkit/focusEditable';
  import { nags, isNagKey, blunderNags } from '$features/pgn/nags';
  import { navigatePrevMove } from '$features/pgn/pgnNavigate';

  let editingCommentPath = $state<string | null>(null);
  let editingLineCommentPath = $state<string | null>(null);
  let editingGameComment = $state(false);

  interface CustomPgnDate {
    year?: number;
    month?: number;
    day?: number;
    value?: string;
  }

  // Svelte action: hover tooltip for NAG symbols, appended to body to escape overflow clipping
  function tooltipAction(node: HTMLElement, text: string | undefined) {
    if (!text) return;

    let tooltip: HTMLDivElement | null = null;

    function createTooltip() {
      if (!text) return;
      tooltip = document.createElement('div');
      tooltip.className = 'nagTooltip global';
      tooltip.textContent = text;
      document.body.appendChild(tooltip); // Escape parent overflow

      const nodeRect = node.getBoundingClientRect();
      const tooltipRect = tooltip.getBoundingClientRect();

      // Default: Centered above the move
      let top = nodeRect.top - tooltipRect.height - 8;
      let left = nodeRect.left + nodeRect.width / 2 - tooltipRect.width / 2;

      // Boundary Logic
      if (top < 0) top = nodeRect.bottom + 8; // Flip below if off top screen
      if (left < 8) left = 8; // Keep off left edge
      if (left + tooltipRect.width > window.innerWidth - 8) {
        left = window.innerWidth - tooltipRect.width - 8; // Keep off right edge
      }

      tooltip.style.top = `${top}px`;
      tooltip.style.left = `${left}px`;

      // Request animation frame ensures transition fires
      requestAnimationFrame(() => tooltip?.classList.add('visible'));
    }

    function removeTooltip() {
      if (tooltip) {
        tooltip.remove();
        tooltip = null;
      }
    }

    node.addEventListener('mouseenter', createTooltip);
    node.addEventListener('mouseleave', removeTooltip);

    return {
      destroy() {
        node.removeEventListener('mouseenter', createTooltip);
        node.removeEventListener('mouseleave', removeTooltip);
        removeTooltip();
      },
    };
  }
</script>

<script lang="ts">
  // Retrieve the instance created by the parent
  const gameStore = getContext<GameStore>('GAME_STORE');
  // Chapters can only be added in the card creation / editing window; review is a scratch board
  const isEditorWindow = getContext<boolean>('IS_EDITOR_WINDOW') ?? false;

  let activeNagEditPath = $state<PgnPath | null>(null);
  let activeNagEditList = $state<string[]>([]);
  let editingTags = $state(false);

  let props: { moves?: CustomPgnMove[] } = $props();

  const moves = $derived(props.moves ?? gameStore.rootMoves);

  const lastOpeningMatch = $derived.by(() => {
    if (!moves) return null;

    const length = Math.min(moves.length - 1, 25);
    // Iterate backward to find the last match efficiently
    for (let i = length; i >= 0; i--) {
      const fenAfter = moves[i].after.split(' ')[0];
      if (lichessBook[fenAfter]) {
        return {
          index: i,
          move: moves[i],
          openingData: lichessBook[fenAfter],
        };
      }
    }

    return null;
  });

  $inspect(lastOpeningMatch);

  const tags = $derived.by(() => {
    const rawTags = gameStore.rootGame?.tags;
    if (!rawTags) return undefined;

    // Rebuild the object, omitting any keys where the value is '?'
    return Object.fromEntries(Object.entries(rawTags).filter(([_, value]) => value !== '?'));
  });

  const hasTags = $derived(tags && Object.keys(tags).length > 0);

  // --- Reactive Game Result Formatter ---
  const formattedResult = $derived.by(() => {
    if (!tags?.Result || tags.Result === '*' || isVariation) return null;

    const black = tags.Black;
    const white = tags.White;

    // Handle Wins / Losses
    if (tags.Result === '1-0' || tags.Result === '0-1') {
      const victor = tags.Result === '1-0' ? `${white} Victorious` : `${black} Victorious`;

      return `Checkmate : ${victor}`;
    }

    // Handle Draws
    if (tags.Result === '1/2-1/2') {
      const drawRule = tags._Draw_Type;

      if (drawRule) return drawRule;
    }

    return tags.Result; // Fallback
  });

  // Calculate variation depth dynamically based on the path of the first move
  const varDepth = $derived.by(() => {
    if (!moves || moves.length === 0) return 0;
    return moves[0].pgnPath.filter((step) => step === 'v').length;
  });

  // Automatically determine our state based on the depth!
  const isVariation = $derived(varDepth > 0);
  const isSubVariation = $derived(varDepth > 1);
  const withBrackets = $derived(varDepth > 1); // Depth 1 uses block layout, Depth 2+ uses physical brackets

  const gameComment = $derived.by(() => {
    const comment = gameStore.rootGame?.gameComment?.comment;
    if (isPuzzleMode && !gameStore.getUserConfig.showPuzzleComments) return undefined;
    return comment;
  });

  const currentPgnPathKey = $derived(gameStore.currentPathKey);

  // --- Filter logic for Puzzle mode ---
  const isPuzzleMode = $derived(/^(Puzzle|Study)$/.test(gameStore.boardMode));
  const isViewerMode = $derived(gameStore.boardMode === 'Viewer');

  const playedMoves = $derived.by(() => {
    const set = new Set<string>();
    let curr = gameStore.pgnPath;
    while (curr && curr.length > 0) {
      set.add(curr.join(','));
      curr = navigatePrevMove(curr);
    }
    return set;
  });

  const renderMoves = $derived.by(() => {
    if (!moves) return [];
    if (!isPuzzleMode) return moves;

    const showComments = gameStore.getUserConfig.showPuzzleComments;
    const filtered = [];

    for (const move of moves) {
      const wasMainMovePlayed = playedMoves.has(move.pgnPath.join(','));

      let visibleVariations: CustomPgnMove[][] = [];
      if (move.variations && move.variations.length > 0) {
        visibleVariations = move.variations.filter(
          (variationLine) =>
            variationLine.length > 0 && playedMoves.has(variationLine[0].pgnPath.join(',')),
        );
      }

      if (wasMainMovePlayed || visibleVariations.length > 0) {
        // Safe shallow clone to avoid state mutation errors
        const filteredMove = {
          ...move,
          variations: visibleVariations,
        };

        // Strip the inner comments if the user has disabled them for puzzles
        if (!showComments) {
          delete filteredMove.commentAfter;
          delete filteredMove.commentMove;
        }

        filtered.push(filteredMove);
      }
    }
    return filtered;
  });

  // -----------------------------------------

  // Auto-scroll to current move logic
  $effect(() => {
    // We depend on currentPgnPathKey to trigger the scroll
    const activeKey = currentPgnPathKey;
    const activeEl = document.querySelector(`[data-path-key="${activeKey}"]`);
    const viewerEl = document.querySelector('#pgnViewer');
    if (activeEl) {
      activeEl.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'nearest',
      });
    } else if (viewerEl) {
      viewerEl.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
        inline: 'start',
      });
    }
  });

  $effect(() => {
    if (gameStore.activeContextMenu && !isVariation) {
      const handleScroll = () => {
        gameStore.closeContextMenu();
      };

      // Use capture phase to catch scrolls on any nested container
      window.addEventListener('scroll', handleScroll, true);

      return () => {
        window.removeEventListener('scroll', handleScroll, true);
      };
    }
  });

  /*
   * HELPER FUNCTIONS
   */

  function formatPgnDate(dateObj: CustomPgnDate | null | undefined): string {
    if (!dateObj) return '';

    const { year, month, day } = dateObj;

    // Validate types and ranges
    const hasValidYear = typeof year === 'number' && year >= 1000 && year <= 9999;
    const hasValidMonth = typeof month === 'number' && month >= 1 && month <= 12;
    const hasValidDay = typeof day === 'number' && day >= 1 && day <= 31;

    if (hasValidYear && hasValidMonth && hasValidDay) {
      // JS Month is 0-indexed
      const date = new Date(year, month - 1, day);

      // Guard against invalid calendar dates (e.g., Feb 30)
      if (!isNaN(date.getTime()) && date.getDate() === day) {
        return date.toDateString();
      }
    }

    // Fallback for values like: "1994.??.??"
    if (hasValidYear) {
      return `${year}`;
    }

    return '';
  }


  function onMoveClick(e: MouseEvent | KeyboardEvent, path: PgnPath) {
    // Ctrl + click: "Explore move"; Ctrl + Shift + click: "Explore position"
    if (e.ctrlKey && isEditorWindow) {
      const move = gameStore.getMoveByPath(path);
      if (move) {
        window.getSelection()?.removeAllRanges(); // Shift + click selects text
        gameStore.addChapterFromMove(move, !e.shiftKey);
        return;
      }
    }

    if (path?.join(',') === currentPgnPathKey) return;

    if (isPuzzleMode) {
      gameStore.timerStore.stop();
      const pathMove = gameStore.getMoveByPath(path);
      const isPuzzleTurn = pathMove?.turn === gameStore.playerColor[0];
      if (isPuzzleTurn) {
        gameStore.pgnPath = navigatePrevMove(path);
      } else {
        gameStore.pgnPath = path;
      }
    } else {
      gameStore.pgnPath = path;
    }
  }

  function onKeyDown(event: KeyboardEvent, path: PgnPath): void {
    // Enter/Space activate a focused move like a plain click. With a modifier held the key
    // belongs to the global shortcuts (Ctrl + Space pauses the engine), and must not count
    // as a Ctrl + click, which extracts the move into a new chapter.
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); // Prevent scrolling for Space
      onMoveClick(event, path);
    }
  }

  function getNagDetails(move: CustomPgnMove) {
    if (!move.nag?.length) return [];

    return move.nag.filter(isNagKey).map((key) => {
      let nagClass = '';
      if (blunderNags.includes(key)) nagClass = 'nag-fail';
      else if (['$1', '$1000'].includes(key)) nagClass = 'nag-pass';
      else if (key === '$3') nagClass = 'nag-perfect';
      else if (key === '$6') nagClass = 'nag-inac';

      return {
        key, // Used for the #each block
        title: nags[key]?.[0],
        symbol: nags[key]?.[1],
        nagClass,
      };
    });
  }

  function handleInlineSave(path: PgnPath, event: FocusEvent | KeyboardEvent) {
    const pathKey = path.join(',');
    // Guard against the Enter key triggering a secondary blur event
    if (editingCommentPath !== pathKey) return;

    const target = event.currentTarget as HTMLElement;
    if (!target.isContentEditable) return; // GUARD: Ignore teardown blur events

    const newText = target.textContent?.trim() || '';

    // Pass undefined if empty to completely remove the comment
    gameStore.setMoveComment(path, newText === '' ? undefined : newText);

    editingCommentPath = null;
  }

  function handleLineCommentSave(path: PgnPath, event: FocusEvent | KeyboardEvent) {
    const pathKey = path.join(',');
    if (editingLineCommentPath !== pathKey) return;

    const target = event.currentTarget as HTMLElement;
    if (!target.isContentEditable) return; // GUARD: Ignore teardown blur events

    const newText = target.textContent?.trim() || '';

    // NOTE: Call whatever method you use to set the `commentMove` property here
    gameStore.setMoveLineComment(path, newText === '' ? undefined : newText);
    editingLineCommentPath = null;
  }

  function handleGameCommentSave(event: FocusEvent | KeyboardEvent) {
    if (!editingGameComment) return; // Guard against double-fire

    const target = event.currentTarget as HTMLElement;
    if (!target.isContentEditable) return; // GUARD: Ignore teardown blur events

    const newText = target.textContent?.trim() || '';
    const finalVal = newText === '' ? undefined : newText;

    gameStore.setGameComment(finalVal);

    editingGameComment = false;
  }

  function editNags(path: PgnPath) {
    const move = gameStore.getMoveByPath(path);

    // Explicitly filter out template tracking indices (>1000) from the UI array
    activeNagEditList = (move?.nag || []).filter((n) => {
      const num = parseInt(n.replace('$', ''), 10);
      return !isNaN(num) && num < 1000;
    });

    activeNagEditPath = path;
  }

  function handleNagSave(path: PgnPath, uiNags: string[]) {
    const move = gameStore.getMoveByPath(path);

    // Grab the system/template tracker values that we purposefully hid from the editor
    const internalNags = (move?.nag || []).filter((n) => {
      const num = parseInt(n.replace('$', ''), 10);
      return !isNaN(num) && num >= 1000;
    });

    // Recombine your clean user-toggled selections with the system tags
    gameStore.setMoveNags(path, [...uiNags, ...internalNags]);
  }

  /**
   * Middle click on a move deletes it and everything after it, like "Delete from here".
   * Acts on the press: on Linux, Anki's web view keeps the middle button's release for
   * itself (middle-click paste), so auxclick/click never reach the page there.
   * preventDefault also stops the browser's autoscroll.
   */
  function handleMiddleClick(e: MouseEvent, path: PgnPath) {
    if (e.button !== 1) return;
    e.preventDefault();
    if (!isViewerMode) return;
    gameStore.closeContextMenu();
    gameStore.deleteMove(path);
  }

  function handleContextMenu(e: MouseEvent, path: PgnPath) {
    e.preventDefault();

    // The move menu is for editing, which happens in the PGN editor, not review
    if (!isViewerMode || !isEditorWindow) return;

    // Menu estimated dimensions (Could calculate but lazy)
    const menuWidth = 180;
    const menuHeight = 130;

    // Prevent spilling off the right edge
    let x = e.clientX;
    if (x + menuWidth > window.innerWidth) {
      x = window.innerWidth - menuWidth - 8;
    }

    // Prevent spilling off the bottom edge (flip upwards if it overflows)
    let y = e.clientY;
    if (y + menuHeight > window.innerHeight) {
      y = e.clientY - menuHeight; // Render above the cursor instead
      if (y < 0) y = 8; // Safety check for small viewports
    }

    gameStore.openContextMenu(path, x, y);
  }

  function closeContext() {
    gameStore.closeContextMenu();
  }
</script>

<!-- === 1. UTILITY SNIPPETS === -->
{#snippet nullItem()}
  <span class="nullMove">|...|</span>
{/snippet}

{#snippet moveNum(move: CustomPgnMove)}
  <span class="move-number">
    {move.moveNumber}{move.turn === 'b' && isVariation ? '...' : '.'}
  </span>
{/snippet}

{#snippet moveText(move: CustomPgnMove, nagList: any[])}
  {move.notation.notation}
  {#each nagList as nag (nag.key)}
    {#if nag.symbol}
      <span class="moveNag {nag.nagClass}" use:tooltipAction={nag.title}>
        {nag.symbol}
      </span>
    {/if}
  {/each}
{/snippet}

{#snippet renderComment(move: CustomPgnMove, commentDiag?: any)}
  {@const commentAfter = move.commentAfter}

  {#if commentDiag?.opening}
    {@const cleanName = commentDiag.opening.replace(/[^a-zA-Z0-9 ]/g, '').replace(/\s+/g, '_')}
    {@const url = `https://lichess.org/opening/${cleanName}`}
    <span class="commentDiag">
      <a
        href={url}
        onclick={(e) => {
          e.preventDefault();
          openLink('chessRs:openExplorer', url);
        }}>{commentDiag.opening}</a
      >
    </span>
  {:else if commentDiag?.drawStr}
    <span class="commentDiag">
      {commentDiag.drawStr}
    </span>
  {/if}<!--

-->{#if commentDiag && commentAfter}
    {#if !isVariation}
      <hr />
    {:else}
      |
    {/if}
  {/if}<!--

-->{#if commentAfter}
    <span class="commentAfter">
      {commentAfter}
    </span>
  {/if}
{/snippet}

<!-- === 2. THE CORE SEQUENCE SNIPPET === -->
{#snippet sequenceContent()}
  {@const dateStr = tags?.Date ? formatPgnDate(tags.Date) : ''}
  <!-- Game Comment -->
  {#if tags && hasTags && !isVariation}
    <!-- Double click to edit the tags is a mouse-only shortcut -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="pgn-tags"
      ondblclick={() => {
        if (isViewerMode && isEditorWindow) editingTags = true;
      }}
    >
      {#if tags.White && tags.Black}
        <span class="tag-players">
          <span style:color="var(--white-adv)">
            {gameStore.playerName}
          </span>
          <span class="md-small">
            <IconSwords />
          </span>
          <span style:color="var(--black-adv)">
            {gameStore.opponentName}
          </span>
        </span>
        {#if formattedResult}
          <span class="tag-details"> • {formattedResult}</span>
        {/if}
        <hr />
      {/if}
      <div class="tag-details">
        {#if tags.Event}
          <b>{tags.Event}</b>
        {/if}
        {#if dateStr}
          <span>
            {#if tags.Event}
              •
            {/if}
            {dateStr}
          </span>
        {/if}
      </div>
    </div>
  {/if}
  {#if (gameComment || editingGameComment) && !isVariation}
    {#key editingGameComment}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <span
        class="comment gameComment"
        data-placeholder="Type..."
        class:is-editing={editingGameComment}
        contenteditable={editingGameComment ? 'plaintext-only' : false}
        use:focusEditable={editingGameComment}
        ondblclick={() => {
          if (isViewerMode && isEditorWindow) editingGameComment = true;
        }}
        onblur={handleGameCommentSave}
        onkeydown={(e) => {
          e.stopPropagation();
          if (e.key === 'Backspace' && e.ctrlKey) {
            e.preventDefault(); // Stop native word-delete
            e.currentTarget.textContent = ''; // Clear the content
            return; // Exit early
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleGameCommentSave(e);
          }
          if (e.key === 'Escape') {
            editingGameComment = false;
            e.currentTarget.textContent = gameComment || '';
          }
        }}
        role="textbox"
        tabindex="0"
      >
        {gameComment || ''}
      </span>
    {/key}
  {/if}

  <!-- Line Comments -->
  {#if renderMoves && renderMoves.length > 0}
    {@const firstMove = renderMoves[0]}
    {@const firstPathKey = firstMove.pgnPath.join(',')}
    {@const isEditingLine = editingLineCommentPath === firstPathKey}

    {#snippet lineCommentSpan(isInline: boolean)}
      {#key isEditingLine}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <span
          class="comment line-comment"
          data-placeholder="Type..."
          class:inline={isInline}
          class:is-editing={isEditingLine}
          contenteditable={isEditingLine ? 'plaintext-only' : false}
          inputmode={isEditingLine ? 'text' : undefined}
          virtualkeyboardpolicy={isEditingLine ? 'manual' : undefined}
          use:focusEditable={isEditingLine}
          ondblclick={() => {
            if (isViewerMode && isEditorWindow) editingLineCommentPath = firstPathKey;
          }}
          onblur={(e) => handleLineCommentSave(firstMove.pgnPath, e)}
          onkeydown={(e) => {
            if (isEditingLine) e.stopPropagation();
            if (e.key === 'Backspace' && e.ctrlKey) {
              e.preventDefault(); // Stop native word-delete
              e.currentTarget.textContent = ''; // Clear the content
              return; // Exit early
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleLineCommentSave(firstMove.pgnPath, e);
            }
            if (e.key === 'Escape') {
              editingLineCommentPath = null;
            }
          }}
          role="textbox"
          tabindex="0"
        >
          {firstMove.commentMove || ''}
        </span>
      {/key}
    {/snippet}

    {#if firstMove.commentMove !== undefined || isEditingLine}
      {#if isSubVariation}
        {@render lineCommentSpan(true)}
      {:else}
        <div class="line-comment-wrapper">
          {@render lineCommentSpan(false)}
        </div>
      {/if}
    {/if}
  {/if}

  <!-- Moves Loop -->
  {#if renderMoves}
    {#each renderMoves as move, i (move.pgnPath.join(','))}
      {@const pathKey = move.pgnPath.join(',')}
      {@const nagList = getNagDetails(move)}
      {@const isCurrent = pathKey === currentPgnPathKey}
      {@const interactiveProps = {
        'data-path-key': pathKey,
        onclick: (e: MouseEvent) => onMoveClick(e, move.pgnPath),
        oncontextmenu: (e: MouseEvent) => handleContextMenu(e, move.pgnPath),
        onmousedown: (e: MouseEvent) => handleMiddleClick(e, move.pgnPath),
        // Double click adds or edits the move's comment (the first click already selected it).
        // PGN editor only: comments are edits, which don't happen in review.
        ondblclick: (e: MouseEvent) => {
          if (!isViewerMode || !isEditorWindow || e.ctrlKey) return;
          e.preventDefault();
          window.getSelection()?.removeAllRanges(); // a double click selects the move's text
          gameStore.closeContextMenu();
          editingCommentPath = pathKey;
        },
        onkeydown: (e: KeyboardEvent) => onKeyDown(e, move.pgnPath),
        role: 'button' as const,
        tabindex: 0,
      }}

      {#if isVariation}
        <span
          class="variation-move-group"
          class:tappable={!isCurrent}
          class:current={isCurrent}
          {...interactiveProps}
        >
          <!-- Check if we trigger the move number. -->
          <!-- Move is white or move is first move of a new line. -->
          <!-- the previous move had a variation or comment -->

          {#if move.turn === 'w' || i === 0 || (i > 0 && renderMoves[i - 1].variations?.length > 0) || (i > 0 && renderMoves[i - 1].commentAfter)}
            {@render moveNum(move)}
          {/if}
          {@render moveText(move, nagList)}
        </span>
      {:else}
        <!-- Mainline 3-column grid layout -->
        {#if i === 0 && move.turn === 'b'}
          {@render moveNum(move)}
          {@render nullItem()}
        {/if}
        {#if move.turn === 'w'}
          {@render moveNum(move)}
        {/if}
        <span class="move tappable" class:current={isCurrent} {...interactiveProps}>
          {@render moveText(move, nagList)}
        </span>
      {/if}

      <!-- Move Comment -->
      {@const opening =
        lastOpeningMatch?.index === i ? lastOpeningMatch.openingData.name : undefined}
      {@const drawStr = move.commentDiag._Draw_Type}
      {@const commentDiag = opening || drawStr ? { opening, drawStr } : undefined}
      {@const shouldRenderComment = !!(move.commentAfter || commentDiag)}
      <!-- A comment block is shown: an existing comment, or one being added -->
      {@const showsComment = shouldRenderComment || editingCommentPath === pathKey}
      {#if showsComment}
        {#if move.turn === 'w' && !isVariation}
          {@render nullItem()}
        {/if}

        {@const isEditing = editingCommentPath === pathKey}
        {#key isEditing}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <span
            class="comment"
            data-placeholder="Type..."
            class:has-variation={!isVariation && move.variations?.length > 0}
            class:lastContainer={i === renderMoves.length - 1}
            class:is-variation={isVariation}
            class:is-editing={isEditing}
            contenteditable={isEditing ? 'plaintext-only' : false}
            inputmode={isEditing ? 'text' : undefined}
            virtualkeyboardpolicy={isEditing ? 'manual' : undefined}
            use:focusEditable={isEditing}
            ondblclick={() => {
              // Comments are edited in the PGN editor only
              if (isViewerMode && isEditorWindow) editingCommentPath = pathKey;
            }}
            onblur={(e) => handleInlineSave(move.pgnPath, e)}
            onkeydown={(e) => {
              e.stopPropagation();
              if (e.key === 'Backspace' && e.ctrlKey) {
                e.preventDefault(); // Stop native word-delete
                e.currentTarget.textContent = ''; // Clear the content
                return; // Exit early
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleInlineSave(move.pgnPath, e);
              }
              if (e.key === 'Escape') {
                editingCommentPath = null;
                e.currentTarget.textContent = move.commentAfter || '';
              }
            }}
            role="textbox"
            tabindex="0"
          >
            {#if isEditing}
              {move.commentAfter || ''}
            {:else}
              {@render renderComment(move, commentDiag)}
            {/if}
          </span>
        {/key}
        {#if move.turn === 'w' && i < renderMoves.length - 1 && !isVariation && !move.variations?.length}
          {@render moveNum(move)}
          {@render nullItem()}
        {/if}
      {/if}

      <!-- Nested Variations -->
      {#if move.variations && move.variations.length > 0}
        <!-- The comment block already filled black's slot -->
        {#if move.turn === 'w' && !showsComment && !isVariation}
          {@render nullItem()}
        {/if}

        {#snippet variationLoop()}
          {#each move.variations as variationLine, v_idx (v_idx)}
            {#if !isVariation}
              <div class="variation-row" class:separator={v_idx > 0}>
                <PgnViewer moves={variationLine} />
              </div>
            {:else}
              <PgnViewer moves={variationLine} />
              {#if v_idx < move.variations.length - 1}
                <span class="sub-var-spacing"> </span>
              {/if}
            {/if}
          {/each}
        {/snippet}

        {#if !isVariation}
          <div
            class="altLine top-level-container"
            class:lastContainer={i === renderMoves.length - 1}
          >
            {@render variationLoop()}
          </div>
        {:else}
          {@render variationLoop()}
        {/if}

        {#if move.turn === 'w' && i < renderMoves.length - 1 && !isVariation}
          {@render moveNum(move)}
          {@render nullItem()}
        {/if}
      {/if}

      <!-- Fill trailing mainline gaps -->
      <!-- Skipped when a comment was rendered (written, auto-generated opening/draw text, or one
           being typed): the comment block has already filled black's slot -->
      {#if i === renderMoves.length - 1 && move.turn === 'w' && !isVariation && !showsComment && (!move.variations || move.variations.length === 0)}
        {@render nullItem()}
      {/if}
    {/each}
  {/if}
{/snippet}

<!-- === 3. CONDITIONAL BRACKET WRAPPER === -->
{#if withBrackets}
  <span class="sub-variation-brackets">
    {@render sequenceContent()}
  </span>
{:else}
  {@render sequenceContent()}
{/if}

{#if !isVariation && gameStore.canSetUpChapter}
  <EmptyChapterTools />
{/if}

<!-- === 4. ABSOLUTE POPUPS === -->
{#if activeNagEditPath}
  <NagEditorPopup
    path={activeNagEditPath}
    currentNags={activeNagEditList}
    onSave={handleNagSave}
    onClose={() => (activeNagEditPath = null)}
  />
{/if}

{#if gameStore.activeContextMenu && !isVariation}
  {@const ctxPath = gameStore.activeContextMenu.path}
  {@const ctxMove = gameStore.getMoveByPath(ctxPath)}

  <div
    class="context-menu"
    style="top: {gameStore.activeContextMenu.y}px;
    left: {gameStore.activeContextMenu.x}px;"
    use:clickOutside={closeContext}
  >
    <button
      onclick={() => {
        gameStore.deleteMove(ctxPath);
        closeContext();
      }}
    >
      <IconDelete /> Delete from here
    </button>

    {#if ctxMove && isEditorWindow}
      <button
        title="New chapter with this move as its first move (Ctrl + Click)"
        onclick={() => {
          gameStore.addChapterFromMove(ctxMove, true);
          closeContext();
        }}
      >
        <IconAdd /> Explore move
      </button>
      <button
        title="New chapter starting from the position after this move (Ctrl + Shift + Click)"
        onclick={() => {
          gameStore.addChapterFromMove(ctxMove, false);
          closeContext();
        }}
      >
        <IconAdd /> Explore position
      </button>
    {/if}

    {#if ctxPath.includes('v')}
      {@const vIndex = ctxPath.lastIndexOf('v')}
      {@const varListIndex = ctxPath[vIndex + 1] as number}

      {#if varListIndex > 0}
        <button
          onclick={() => {
            gameStore.promoteVariation(ctxPath);
            closeContext();
          }}
        >
          <IconArrowUp /> Promote variation
        </button>
      {/if}
      <button
        onclick={() => {
          gameStore.makeMainline(ctxPath);
          closeContext();
        }}
      >
        <IconUpgrade /> Make mainline
      </button>
    {/if}

    <!-- Game & Line Comments -->
    {#if ctxPath.length === 1 && ctxPath[0] === 0}
      <button
        onclick={() => {
          editingGameComment = true;
          closeContext();
        }}
      >
        <IconEdit />
        {gameComment ? 'Edit game comment' : 'Add game comment'}
      </button>
    {/if}
    {#if ctxPath.length > 1 && ctxPath[ctxPath.length - 1] === 0}
      <button
        onclick={() => {
          editingLineCommentPath = ctxPath.join(',');
          closeContext();
        }}
      >
        <IconEdit />
        {ctxMove?.commentMove ? 'Edit line comment' : 'Add line comment'}
      </button>
    {/if}

    <!-- Standard Move Comment -->
    <button
      onclick={() => {
        editingCommentPath = ctxPath.join(',');
        closeContext();
      }}
    >
      <IconEdit />
      {ctxMove?.commentAfter ? 'Edit move comment' : 'Add move comment'}
    </button>

    <button
      onclick={() => {
        editNags(ctxPath);
        closeContext();
      }}
    >
      <IconInfo /> Edit annotations (NAGs)
    </button>
  </div>
{/if}

{#if editingTags}
  <TagEditorPopup onClose={() => (editingTags = false)} />
{/if}

<style lang="scss">
  .pgn-tags {
    @include unselectable;
    cursor: text;
    grid-column: 1 / -1;
    padding: 0.5em;
    background: var(--surface-primary);
    border-bottom: var(--border-thin);

    .tag-players {
      font-size: 0.9em;
      font-weight: 600;
      color: var(--text-primary);

      .md-small {
        font-size: 0.75em;
      }
    }

    .tag-details {
      font-size: 0.85em;
      color: var(--text-muted);
    }
  }

  .move-number {
    @include unselectable;
    padding: 0.1em;
    background-color: var(--surface-primary);
    border-right: var(--border-thin);
    @include flex-center;
  }

  .move,
  .nullMove {
    @include unselectable;
    padding: 0.1em;
    background-color: var(--surface-primary);
    @include flex-center;
  }

  .move {
    scroll-margin: calc($button-size-calc + 40px);
    cursor: pointer;
    position: relative;
    box-sizing: border-box;
    font-weight: 500;

    &:hover,
    &.current {
      background: var(--surface-hover);
    }

    &:hover {
      background: var(--surface-hover);
      box-shadow: inset 0px 0px 3px rgba(0, 0, 0, 0.7);
    }

    &.current {
      box-shadow: inset 0px 0px 2px rgba(0, 0, 0, 1);
      cursor: default;
    }
  }

  .sub-variation-brackets {
    &::before {
      content: '(\00A0'; /* Locks opening bracket to the first item */
      color: var(--surface-primary);
      font-weight: 700;
    }
    &::after {
      content: '\00A0)'; /* Locks closing bracket to the last item */
      color: var(--surface-primary);
      font-weight: 700;
    }
  }

  .cid-badge {
    color: var(--status-pass);
    font-size: 0.8em;
    margin-left: 2px;
  }

  .moveNag {
    padding: 0em;
    padding-left: 0.3em;
    font-weight: 550;
    color: var(--text-muted);
    /* Color nag for good and blunder */
    &.nag-fail {
      color: var(--status-fail);
    }
    &.nag-pass {
      color: var(--status-pass);
    }
    &.nag-perfect {
      color: var(--status-perfect);
    }
    &.nag-inac {
      color: var(--status-inac);
    }
  }

  .nullMove {
    color: var(--text-muted);
    cursor: default;
  }

  .comment {
    outline: none;
    font-size: 0.8em;
    color: var(--text-primary);
    padding: 0.2em 0.4em;
    background: var(--surface-hover);
    position: relative; /* Essential for positioning the border line */

    /* --- ANKIDROID KEYBOARD --- */
    -webkit-user-select: text;
    user-select: text;

    .commentDiag {
      font-weight: 600;
      font-style: normal;
    }

    &.is-variation {
      &::before {
        content: '[\00A0';
        color: var(--surface-primary);
        font-weight: 600;
        font-style: normal;
      }
      &::after {
        content: '\00A0]'; /* Non-breaking space ties bracket to the last word */
        color: var(--surface-primary);
        font-weight: 600;
        font-style: normal;
      }
      .commentDiag {
        float: none;
      }

      &:empty::before {
        content: '[\00A0' attr(data-placeholder);
        color: var(--text-muted);
        font-weight: normal;
      }

      &:empty::after {
        color: var(--text-muted);
        font-weight: normal;
      }
    }

    &.is-editing {
      outline: 1px dashed var(--surface-interactive, #2196f3);
      outline-offset: -1px; /* Keeps outline inside the padding box */
      background: var(--surface-hover);
      font-style: normal;
      cursor: text;
    }

    &.has-variation:not(.altLine) {
      border-bottom: 0;
    }
    &.gameComment {
      border-top: 0;
      &:empty::before {
        content: attr(data-placeholder);
        color: var(--text-muted);
        pointer-events: none; /* Ensures clicking the placeholder focuses the parent */
      }
    }
    &.has-variation:not(.altLine)::after {
      content: '';
      display: block; /* Makes the pseudo-element behave like a block element */
      position: absolute; /* Positions the separator relative to its parent */
      bottom: 0; /* Aligns the separator to the bottom of the container */
      left: 0;
      right: 0;
      height: 1px;
      background-color: transparent;

      box-shadow: 0px 1px 1px rgba(0, 0, 0, 1);
    }

    &:empty::before {
      content: attr(data-placeholder);
      color: var(--text-muted);
      pointer-events: none; /* Ensures clicking the placeholder focuses the parent */
    }
  }

  .line-comment-wrapper {
    width: 100%;
    border-bottom: 1px dashed var(--surface-primary);
    padding-top: 0.2em;
    margin-bottom: 0.2em;
    display: block;

    .line-comment {
      display: inline-block;
      border: none;
      background: transparent;
      padding: 0.2em 0.4em;
      margin: 0;

      &.is-editing {
        background: var(--surface-hover);
      }
      &:empty::before {
        content: attr(data-placeholder);
        color: var(--text-muted);
        font-weight: normal;
      }
    }
  }

  .line-comment.inline {
    display: inline;
    border: none;
    background: transparent;
    margin: 0;
    padding: 0.2em 0.4em;

    &.is-editing {
      background: var(--surface-hover);
    }
  }

  .variation-move-group {
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    font-weight: 600;
    cursor: pointer;
  }

  .altLine {
    @include unselectable;
    background: var(--surface-hover);
    color: var(--text-primary);
    font-size: 0.8em;
    padding: 0.2em;

    span {
      background-color: inherit;
      margin: 0;
      padding: 0.2em;
    }
    /* Prevent the wrapper from doubling up on the padding */
    .variation-move-group {
      padding: 0;
      margin: 0;
      background: transparent;
    }

    .variation-move-group {
      padding: 0 0.2em;
      margin: 0;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 4px;
    }

    .variation-move-group:hover,
    .variation-move-group.current {
      background: var(--surface-primary);
      border: 1px solid var(--surface-secondary);
    }

    /* Clean up the move-number so the group background shines through */
    .move-number {
      justify-content: flex-start;
      border-right: 0px; /* Removes mainline separator */
      background: transparent;
      padding: 0;
      margin-right: 0.25em; /* Breathing room before notation */
    }

    .comment {
      margin-left: 0;
      border: 0;
      font-size: 1em;
      display: inline;
      &.is-editing {
        display: inline-flex;
        padding: 0 0.4em;
      }
    }
    :global(.nagTooltip) {
      background: var(--surface-secondary);
    }
  }

  .altLine,
  .comment {
    grid-column: 1 / -1;
    border: var(--border-thin);
    border-left: 0;
    border-right: 0;
  }

  .top-level-container {
    display: flex;
    flex-direction: column;
    gap: 0.4em; /* Gap between distinct variation lines */
    padding-left: 0.5em;
  }

  .lastContainer {
    border-bottom: 0;
  }

  .variation-row {
    display: block;
    line-height: 1.6;

    /* Add a separator line if it's not the first one */
    &.separator {
      border-top: 1px solid var(--surface-primary); /* Subtle separator */
      padding-top: 0.2em;
      margin-top: -0.2em;
    }
  }
  :global(.nagTooltip.global) {
    text-align: center;
    position: fixed; /* Bound to viewport, not parent */
    z-index: 9999;
    background: var(--surface-secondary);
    box-shadow: var(--shadow-strong);
    padding: 0.3em;
    border-radius: var(--border-radius-global);
    border: var(--border-thin);
    font-size: 0.8em;
    font-style: italic;
    max-width: 200px;
    pointer-events: none; /* Prevents tooltip from blocking hover events */

    /* Animation */
    opacity: 0;
    transition: opacity 0.2s ease;
  }

  :global(.nagTooltip.global.visible) {
    opacity: 1 !important;
  }

  .context-menu {
    position: fixed;
    z-index: 9999;
    background-color: var(--surface-primary, #fff);
    border: 2px solid var(--surface-hover, #ccc);
    border-radius: 6px;
    padding: 0.3rem 0;
    box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.5);
    display: flex;
    flex-direction: column;

    button {
      all: unset; /* Strips default anki styling */
      padding: 0.4rem 0.6rem;
      font-size: 0.85rem;
      color: var(--text-primary);
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.5em;

      &:hover {
        color: var(--surface-primary, #111);
        background-color: var(--surface-interactive-hover, #f5f5f5);
      }
    }
  }
</style>
