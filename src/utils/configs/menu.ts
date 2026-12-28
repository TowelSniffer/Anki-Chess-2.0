import IconDevBoard from '~icons/material-symbols/developer-board-sharp';
import IconKidStar from '~icons/material-symbols/kid-star-sharp';
import IconEdit from '~icons/material-symbols/edit';
import IconCopy from '~icons/material-symbols/content-copy-sharp';
import IconChessKnight from '~icons/material-symbols/chess-knight';
import IconBackgroundGridSmall from '~icons/material-symbols/background-grid-small';
import IconDelete from '~icons/material-symbols/delete';
import IconRobot from '~icons/material-symbols/robot-2';
import IconInfo from '~icons/material-symbols/info';
import IconPalette from '~icons/material-symbols/palette-sharp';
import IconSettings from '~icons/material-symbols/settings-sharp';
import IconAccountTree from '~icons/material-symbols/account-tree';
import IconAnalyse from '~icons/material-symbols/planner-review';

import { BOARD_THEMES } from '$features/board/themeData';
import { spriteSheetImages } from '$utils/toolkit/importAssets';

import { userConfig } from '$stores/userConfig.svelte';
import { GameStore } from '$stores/gameStore.svelte';
import { SAME_AS_ACTIVE_ENGINE } from '$stores/engineStore.svelte';
import type { UserConfigOpts } from '$Types/UserConfig';
import type { MenuItem } from '$components/uiUtility/Dropdown.svelte';
import { copyToClipboard } from '$utils/toolkit/copyToClipboard';
import { editCardInEditor } from '$utils/toolkit/ankiTools';
import { shortcutHint } from '$features/shortcuts/shortcutTip';

/** Menu entries may be conditional (`cond && {...}`); falsy ones are dropped */
type MaybeMenuItem = MenuItem | false | null | undefined | 0 | '';

function compact(items: MaybeMenuItem[]): MenuItem[] {
  return items.filter((item): item is MenuItem => !!item);
}

type BooleanKeys<T> = {
  [K in keyof T]: T[K] extends boolean ? K : never;
}[keyof T];

function setConfigBoolean(key: BooleanKeys<UserConfigOpts>) {
  userConfig.opts[key] = !userConfig.opts[key];
}

/**
 * Engine options are saved to the addon's config file as they change, so they are remembered
 * when Anki restarts: the whole engine block from the PGN editor, the engine choices from review.
 */
function saveEditorOptions() {
  if (typeof pycmd === 'undefined') return;
  // The note settings dialog edits a card type's config; that isn't the user's own choice
  const dialogMode = document.getElementById('chessRs-root')?.getAttribute('data-mode');
  if (dialogMode && dialogMode !== 'pgn-editor') return;
  if ((window as any).__ANKI_DECKS__) {
    pycmd(`chessRs:saveEditorConfig:${JSON.stringify(userConfig.editorOptions)}`);
  } else if (userConfig.hasAddon) {
    pycmd(`chessRs:saveEnginePrefs:${JSON.stringify(userConfig.enginePrefs)}`);
  }
}

/** Choices for the engine a batch job runs on */
export function batchEngineOptions(engines: any[]) {
  return [
    { label: 'Same as active', value: SAME_AS_ACTIVE_ENGINE },
    { label: 'Stockfish.js (Built-in)', value: -1 },
    ...engines.map((eng: any, i: number) => ({
      label: eng.name || `Native Engine ${i + 1}`,
      value: i,
    })),
  ];
}

export function getEngineOptionsData(
  gameStore?: GameStore, // absent in the template config dialog (no board loaded)
  showAdaptiveModal?: () => void,
): MenuItem[] {
  const engines = gameStore?.engineStore?.localEngines || [];

  const activeEngine = engines[userConfig.opts.addonEngineIndex];
  const isMCTS = !!activeEngine?.is_mcts;

  return compact([
    engines.length > 0 && {
      type: 'select',
      label: 'Active Engine',
      tooltip: 'Select which engine to use',
      value: userConfig.opts.addonEngineIndex ?? -1,
      onChange: (val: number) => {
        userConfig.opts.addonEngineIndex = val;
        gameStore?.engineStore.setEngineIndex(val);
        saveEditorOptions();
      },
      options: [
        { label: 'Stockfish.js (Built-in)', value: -1 },
        ...engines.map((eng: any, i: number) => ({
          label: eng.name || `Native Engine ${i + 1}`,
          value: i,
        })),
      ],
    },
    {
      type: 'number',
      label: 'Thinking Time (s)',
      tooltip: 'Default Thinking time for analysis',
      min: 1,
      max: 300,
      value: userConfig.opts.analysisTime,
      onChange: (val: number) => {
        userConfig.opts.analysisTime = val;
        if (typeof pycmd !== 'undefined' && (window as any).__ANKI_DECKS__) {
          pycmd(`chessRs:saveEditorConfig:${JSON.stringify(userConfig.editorOptions)}`);
        }
      },
    },
    !isMCTS && {
      type: 'number',
      label: 'Multi Pv',
      tooltip: 'Default Pv for analysis',
      min: 1,
      max: 5,
      value: userConfig.opts.analysisLines,
      onChange: (val: number) => {
        userConfig.opts.analysisLines = val;
        if (typeof pycmd !== 'undefined' && (window as any).__ANKI_DECKS__) {
          pycmd(`chessRs:saveEditorConfig:${JSON.stringify(userConfig.editorOptions)}`);
        }
      },
    },
    { type: 'separator' },
    // Defaults for the batch jobs below (Analyse PGN, Build Adaptive Tree)
    engines.length > 0 && {
      type: 'select',
      label: 'Batch Engine',
      tooltip:
        'Engine used by Analyse PGN and Build Adaptive Tree. Your active engine is switched back in when the job ends.',
      value: userConfig.opts.batchEngineIndex ?? SAME_AS_ACTIVE_ENGINE,
      onChange: (val: number) => {
        userConfig.opts.batchEngineIndex = val;
        saveEditorOptions();
      },
      options: batchEngineOptions(engines),
    },
    {
      type: 'number',
      label: 'Batch Move Time (s)',
      tooltip: 'Thinking time per move for Analyse PGN, and the default for Build Adaptive Tree',
      min: 0.1,
      max: 60,
      step: 0.1,
      value: userConfig.opts.batchMoveTime,
      onChange: (val: number) => {
        userConfig.opts.batchMoveTime = Math.round(val * 10) / 10;
        saveEditorOptions();
      },
    },
    typeof showAdaptiveModal !== 'undefined' && {
      type: 'action',
      icon: IconAccountTree,
      label: 'Build Adaptive Tree',
      action: showAdaptiveModal,
    },
    gameStore && {
      type: 'action',
      icon: IconAnalyse,
      label: 'Analyse PGN',
      shortcut: shortcutHint('analyseLine'),
      tooltip: 'Evaluate and grade each move from here to the end of the line, using the batch engine',
      action: () => {
        gameStore.analyseLine();
      },
    },
  ]);
}

export function getOptionsData(
  openHelp: () => void,
  openTemplateConfig: () => void,
  gameStore: GameStore,
): MenuItem[] {
  return compact([
    userConfig.hasAddon && !(window as any).__EDITOR_PGN__ && gameStore.boardMode === 'Viewer' && {
      type: 'action',
      icon: IconEdit,
      label: 'Edit Card',
      tooltip:
        'Open this card in the PGN editor to change it. Moves, comments and shapes you added here come along; nothing is saved until you save in the editor.',
      shortcut: shortcutHint('editCard'),
      action: () => editCardInEditor(gameStore),
    },
    {
      type: 'action',
      icon: IconCopy,
      label: 'Copy PGN',
      action: () => {
        const pgnText = gameStore.exportCurrentPgn();
        if (pgnText) {
          copyToClipboard(pgnText);
        }
      },
    },
    gameStore.playlistCache.length > 1 && {
      type: 'action',
      icon: IconCopy,
      label: 'Copy Study',
      tooltip: 'Copy all chapters (with your edits) as one PGN',
      action: () => {
        const studyText = gameStore.exportFullPgn();
        if (studyText) {
          copyToClipboard(studyText);
        }
      },
    },
    {
      type: 'action',
      icon: IconCopy,
      label: 'Copy FEN',
      action: () => {
        const fenStr = gameStore.fen;
        if (fenStr) {
          copyToClipboard(fenStr);
        }
      },
    },
    (window as any).__EDITOR_PGN__ && {
      type: 'action',
      icon: IconCopy,
      label: 'load FEN/PGN from clipboard',
      action: () => {
        const newPgn = prompt('Paste new PGN string:');
        if (newPgn && (window as any).updateRawPgn) {
          (window as any).updateRawPgn(newPgn);
        }
      },
    },
    (window as any).__EDITOR_PGN__ && {
      type: 'action',
      icon: IconRobot,
      label: 'New Game',
      action: () => {
        if ((window as any).updateRawPgn) {
          const newPgn = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
          (window as any).updateRawPgn(newPgn);
        }
      },
    },
    !(window as any).__EDITOR_PGN__ && {
      type: 'separator',
    },
    !(window as any).__EDITOR_PGN__ && {
      type: 'action',
      icon: IconSettings,
      label: 'Config',
      shortcut: shortcutHint('openConfig'),
      action: () => openTemplateConfig(),
    },
    !(window as any).__EDITOR_PGN__ && {
      type: 'action',
      icon: IconInfo,
      label: 'Help',
      shortcut: shortcutHint('openHelp'),
      action: () => openHelp(),
    },
  ]);
}

export function getConfigMenuData(): MenuItem[] {
  return compact([
    {
      label: 'Engine',
      icon: IconDevBoard,
      children: [...getEngineOptionsData()],
    },
    {
      label: 'Board',
      icon: IconBackgroundGridSmall,
      children: compact([
        {
          type: 'toggle',
          label: 'Single Click Move',
          tooltip:
            'If enabled, clicking on destination with only one valid move will make that move. If there are several, the engine picks its best one when it is on.',
          checked: userConfig.opts.singleClickMove,
          onToggle: () => setConfigBoolean('singleClickMove'),
        },
        {
          type: 'toggle',
          label: 'showDests',
          tooltip: 'Show legal moves for selected piece',
          checked: userConfig.opts.showDests,
          onToggle: () => setConfigBoolean('showDests'),
        },
        {
          type: 'toggle',
          label: 'Show Coordinates',
          tooltip: 'Show rank and file labels on the board',
          checked: userConfig.opts.showCoordinates,
          onToggle: () => setConfigBoolean('showCoordinates'),
        },
        {
          type: 'number',
          label: 'Max Board Size (px)',
          tooltip:
            'Largest the board may grow on a big window. On smaller windows (laptops, phones) the board simply fills the window, so one value works across devices.',
          min: 300,
          max: 3000,
          step: 50,
          value: userConfig.opts.maxBoardSize,
          onChange: (val: number) => (userConfig.opts.maxBoardSize = val),
        },
        {
          type: 'toggle',
          label: 'Player Bars',
          tooltip:
            'Show the players above and below the board, as on Lichess: title, name (NN when the PGN has none), rating, the result (on the back, so puzzles are not given away), and the pieces each side has more of with its points ahead. The material is counted from the pieces on the board, so it also works for puzzles. On the back, the top bar also shows the evaluation: from the engine when it is on, otherwise the one saved in the PGN.',
          checked: userConfig.opts.playerBars,
          onToggle: () => setConfigBoolean('playerBars'),
        },
        {
          type: 'number',
          label: 'Animation time (ms)',
          tooltip: 'Set time for piece movement animations',
          min: 100,
          max: 1000,
          step: 100,
          value: userConfig.opts.animationTime,
          onChange: (val: number) => (userConfig.opts.animationTime = val),
        },
      ]),
    },
    {
      label: 'Puzzle',
      icon: IconChessKnight,
      children: compact([
        {
          type: 'toggle',
          label: 'Accept Variations',
          tooltip:
            'Allows pgn variations for puzzle solution. Note: If this is enabled, you can mark a move as a mistake/blunder (?, ??, ?!) to mark a line as a mistake when played.',
          checked: userConfig.opts.acceptVariations,
          onToggle: () => setConfigBoolean('acceptVariations'),
        },
        {
          type: 'toggle',
          label: 'Disable Arrows',
          tooltip: 'Disables alternate line arrows for Puzzle mode.',
          checked: userConfig.opts.disableAltLineArrows,
          onToggle: () => setConfigBoolean('disableAltLineArrows'),
        },
        {
          type: 'separator',
        },
        {
          type: 'number',
          label: 'Handicap',
          tooltip: 'Number of allowed mistakes before auto playing',
          min: 0,
          max: 10,
          value: userConfig.opts.handicap,
          onChange: (val: number) => (userConfig.opts.handicap = val),
        },
        {
          type: 'toggle',
          label: 'Strict Scoring',
          tooltip:
            'Always mark fail when solved if any mistake is made (despite handicap value), or timer runs out',
          checked: userConfig.opts.strictScoring,
          onToggle: () => setConfigBoolean('strictScoring'),
        },
        {
          type: 'separator',
        },
        {
          type: 'number',
          label: 'Timer (s)',
          tooltip: 'Initial time for Puzzle. set to 0 to disable',
          min: 0,
          max: 600,
          value: userConfig.opts.timer / 1000,
          onChange: (val: number) => (userConfig.opts.timer = val * 1000),
        },
        userConfig.opts.timer && {
          type: 'number',
          label: 'Increment (s)',
          tooltip: 'Add time with each correct move',
          min: 0,
          max: 60,
          value: userConfig.opts.increment / 1000,
          onChange: (val: number) => (userConfig.opts.increment = val * 1000),
          indent: true,
        },
      ]),
    },
    {
      label: 'AI Settings',
      icon: IconRobot,
      children: compact([
        {
          type: 'number',
          label: 'AI Move Time (s)',
          tooltip:
            'Default move time time for stockfish AI. Note on weaker harware, setting too low will result in weaker than intended play. (Min 0.3, max 5)',
          min: 0.3,
          max: 5,
          step: 0.1,
          value: userConfig.opts.aiMoveTime,
          onChange: (val: number) => (userConfig.opts.aiMoveTime = Math.round(val * 10) / 10),
        },
        {
          type: 'number',
          label: 'AI ELO',
          tooltip: 'Default UCI_Elo target for stockfish AI. (Min 1320, max 3190).',
          min: 1320,
          max: 3190,
          step: 100,
          value: userConfig.opts.aiElo,
          onChange: (val: number) => (userConfig.opts.aiElo = val),
        },
        {
          type: 'separator',
        },
        {
          type: 'toggle',
          label: 'Show Eval',
          tooltip: 'Toggle whether to show AI evaluation for AI mode.',
          checked: userConfig.opts.aiEval,
          onToggle: () => setConfigBoolean('aiEval'),
        },
      ]),
    },
    {
      label: 'Template',
      icon: IconKidStar,
      children: compact([
        {
          type: 'toggle',
          label: 'Show Comments',
          tooltip: 'Display game, line, and move comments while solving puzzles.',
          checked: userConfig.opts.showPuzzleComments,
          onToggle: () => setConfigBoolean('showPuzzleComments' as any),
        },
        {
          type: 'toggle',
          label: 'User Text on Front',
          tooltip: 'Show textField on front side of note',
          checked: userConfig.opts.frontText,
          onToggle: () => setConfigBoolean('frontText'),
        },
        {
          type: 'separator',
        },
        {
          type: 'toggle',
          label: 'Play Both Sides',
          tooltip:
            'Enables "Study" mode which disables auto response and requires user to play both sides of PGN. Useful for learning games.',
          checked: userConfig.opts.playBothSides,
          onToggle: () => setConfigBoolean('playBothSides'),
        },
        {
          type: 'toggle',
          label: 'Flip PGN',
          tooltip: 
            'The first move is played for you, and you play the other side. On engine cards, the engine makes the first move.',
          checked: userConfig.opts.flipPgn,
          onToggle: () => setConfigBoolean('flipPgn'),
        },
        {
          type: 'toggle',
          label: 'Mirror',
          tooltip: 'Randomises orientation and colour for PGNs with no castle rights',
          checked: userConfig.opts.mirror,
          onToggle: () => setConfigBoolean('mirror'),
        },
        {
          type: 'toggle',
          label: 'Random Orientation',
          tooltip:
            'Randomises orientation, and greys border to prevent knowing which colour has the solution for puzzle.',
          checked: userConfig.opts.randomOrientation,
          onToggle: () => setConfigBoolean('randomOrientation'),
        },
        {
          type: 'separator',
        },
        {
          type: 'toggle',
          label: 'Auto Advance',
          tooltip:
            'Uses anki API to automatically show answer when puzzle is solved. Note: Does not work on anki mobile.',
          checked: userConfig.opts.autoAdvance,
          onToggle: () => setConfigBoolean('autoAdvance'),
        },
        userConfig.opts.autoAdvance &&
          userConfig.opts.timer && {
            type: 'toggle',
            label: 'Timer Advance',
            tooltip: 'Flip card when timer runs out',
            checked: userConfig.opts.timerAdvance,
            onToggle: () => setConfigBoolean('timerAdvance'),
            indent: true,
          },
        {
          type: 'toggle',
          label: 'Save Position',
          tooltip:
            'Disable this if you want The Backside Viewer to load form the start position instead of the last play move in the Front Side.',
          checked: userConfig.opts.storePgnPath,
          onToggle: () => setConfigBoolean('storePgnPath'),
        },
        {
          type: 'separator',
        },
        {
          type: 'toggle',
          label: 'Mute Audio',
          checked: userConfig.opts.muteAudio,
          onToggle: () => setConfigBoolean('muteAudio'),
        },
      ]),
    },
    {
      label: 'Appearance',
      icon: IconPalette,
      children: compact([
        {
          type: 'select',
          label: 'Board',
          value: userConfig.opts.boardTheme,
          onChange: (val: string) => (userConfig.opts.boardTheme = val),
          // Convert the Record into an array of option objects
          options: Object.entries(BOARD_THEMES).map(([key, colors]) => ({
            label: key.charAt(0).toUpperCase() + key.slice(1), // e.g., "Wood", "Ocean"
            value: key,
            color1: colors.light,
            color2: colors.dark,
          })),
        },
        {
          type: 'select',
          label: 'Pieces',
          value: userConfig.opts.pieceTheme,
          onChange: (val: string) => (userConfig.opts.pieceTheme = val),
          options: Object.entries(spriteSheetImages).map(([key, url]) => ({
            label: key,
            value: key,
            sprite: url,
          })),
        },
        {
          type: 'toggle',
          label: 'Light Mode',
          checked: userConfig.opts.lightMode,
          onToggle: () => setConfigBoolean('lightMode'),
        },
      ]),
    },
  ]);
}

export function getDevMenuData(gameStore?: GameStore): MenuItem[] {
  return compact([
    // Developer tools
    ...(gameStore
      ? ([
          {
            type: 'action',
            label: 'Simulate Layout Shift (100px)',
            icon: IconBackgroundGridSmall,
            action: () => {
              const spacer = document.createElement('div');
              spacer.style.height = '100px';
              spacer.style.background = 'rgba(255, 0, 0, 0.2)';
              spacer.textContent = 'DEV SPACER';
              document.body.prepend(spacer);
              console.log('Layout Shift Simulated.');
            },
          },
          {
            type: 'action',
            icon: IconDelete,
            label: 'Clear sessionStorage',
            action: () => sessionStorage.clear(),
          },
          {
            type: 'action',
            label: 'log gameStore.cg',
            action: () => console.log(gameStore.cg),
          },
          {
            type: 'action',
            label: 'log gameStore.rootGame',
            action: () => console.log(JSON.parse(JSON.stringify(gameStore.rootGame))),
          },
          {
            type: 'action',
            label: 'log gameStore.currentMove',
            action: () => console.log(JSON.parse(JSON.stringify(gameStore.currentMove))),
          },
          {
            type: 'action',
            icon: IconAnalyse,
            label: 'Build Adaptive Tree',
            action: async () => {
              if (!gameStore.engineStore.enabled) {
                console.warn('Enable engine first to build tree.');
                return;
              }

              // Arguments: maxDepth, moveTime (ms), cpMargin
              // Setting cpMargin to 50 will accept any move within 0.50 pawns of the best move.
              await gameStore.buildAdaptiveTree(10, 500, 50, true);
            },
          },
          {
            type: 'select',
            label: 'Board Mode',
            options: ['Viewer', 'Puzzle', 'AI', 'Study'],
            value: gameStore.boardMode,
            onChange: (val: any) => {
              (window as any)?.updateChessMode(val);
            },
          },
        ] satisfies MenuItem[])
      : []),
    // Save/Copy button
  ]);
}
