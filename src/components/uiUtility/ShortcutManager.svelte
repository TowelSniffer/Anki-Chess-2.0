<script lang="ts">
  import { getContext } from 'svelte';
  import type { GameStore } from '$stores/gameStore.svelte';
  import { userConfig } from '$stores/userConfig.svelte';
  import { editCardInEditor } from '$anki/actions';
  import { isAnkiDesktop } from '$anki/addon';
  import { isEditorPage } from '$anki/pageData';
  import { matchShortcut, type ShortcutId } from '$features/shortcuts/shortcuts';

  const gameStore = getContext<GameStore>('GAME_STORE');

  const isEditor = isEditorPage();
  const isEditorWindow = getContext<boolean>('IS_EDITOR_WINDOW') ?? false;

  let {
    onToggleHelp,
    onToggleSettings,
    onClearStates,
    isModalOpen = false,
  } = $props<{
    onToggleHelp: () => void;
    onToggleSettings: () => void;
    onClearStates: () => void;
    isModalOpen?: boolean;
  }>();

  const enginePos = $derived.by(() => {
    return {
      fen: gameStore.fen,
      startFen: gameStore.startFen,
      uciMoves: gameStore.currentMove?.historyUci || '',
    };
  });

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && isModalOpen) {
      event.preventDefault();
      onClearStates();
      return;
    }

    // Guard: Ignore if user is typing in a comment or input field
    const target = event.target as HTMLElement;
    if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      return;

    if (event.altKey || event.metaKey) return;

    const shortcut = matchShortcut(event);
    if (!shortcut) return;

    const handler = handlers[shortcut.id];
    if (handler.when && !handler.when()) return;
    if (!handler.keepDefault) event.preventDefault();
    handler.run();
  }

  type Handler = {
    /** Shortcut is ignored (key passes through) unless this holds */
    when?: () => boolean;
    run: () => void;
    /** Leave the browser's default action for the key alone */
    keepDefault?: boolean;
  };

  const isViewer = () => gameStore.boardMode === 'Viewer' && !isModalOpen;
  const canUseAddon = () => isViewer() && !isEditor && userConfig.hasAddon;
  // The card creation / editing window, where chapters and shapes can be changed
  const isEditing = () => isViewer() && isEditorWindow;

  // Keys and descriptions live in shortcuts.ts; every shortcut listed there needs a handler here
  const handlers: Record<ShortcutId, Handler> = {
    nextMove: { when: isViewer, run: () => gameStore.next(), keepDefault: true },
    prevMove: { when: isViewer, run: () => gameStore.prev(), keepDefault: true },
    resetBoard: { when: isViewer, run: () => gameStore.reset(), keepDefault: true },

    flipBoard: { when: () => !isModalOpen, run: () => gameStore.toggleOrientation() },

    engineToggle: { when: isViewer, run: () => gameStore.engineStore.toggle(enginePos) },
    analyseLine: { when: isViewer, run: () => gameStore.analyseLine() },
    enginePause: { when: isViewer, run: () => gameStore.engineStore.toggleAnalysis(enginePos) },

    // Review is a scratch board: changing the note happens in the PGN editor
    editCard: {
      when: () => canUseAddon() && isAnkiDesktop(),
      run: () => editCardInEditor(gameStore),
    },
    previousChapter: { when: isViewer, run: () => gameStore.switchToPreviousChapter() },
    deleteChapter: { when: isEditing, run: () => gameStore.deletePlaylistItem(gameStore.activeGameIndex) },

    openConfig: { when: () => !isEditor, run: () => onToggleSettings() },
    openHelp: { when: () => !isEditor, run: () => onToggleHelp() },
    closeMenus: { run: () => onClearStates() },
  };
</script>

<svelte:window onkeydown={handleKeydown} />
