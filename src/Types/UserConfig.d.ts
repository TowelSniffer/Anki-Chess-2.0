export interface UserConfigOpts {
  flipPgn: boolean;
  mirror: boolean;
  showDests: boolean;
  showCoordinates: boolean;
  disableAltLineArrows: boolean;
  singleClickMove: boolean;
  animationTime: number;
  playerBars: boolean;
  handicap: number;
  autoAdvance: boolean;
  timerAdvance: boolean;
  storePgnPath: boolean;
  strictScoring: boolean;
  acceptVariations: boolean;
  playBothSides: boolean;
  timer: number;
  increment: number;
  randomOrientation: boolean;
  analysisTime: number;
  analysisLines: number;
  muteAudio: boolean;
  frontText: boolean;
  showPuzzleComments: boolean;
  aiMoveTime: number;
  aiElo: number;
  aiEval: boolean;
  lightMode: boolean;
  pieceTheme: string;
  boardTheme: string;
  addonEngineIndex: number;
  /** Largest the board may grow, in px. Smaller windows are unaffected: the board fills them. */
  maxBoardSize: number;
  /** Engine for Analyse PGN / Build Adaptive Tree: -2 same as active, -1 built-in, >=0 addon engine */
  batchEngineIndex: number;
  /** Seconds per move for Analyse PGN (and the tree builder's default) */
  batchMoveTime: number;
  addonEngineAiIndex: number;
  userName: string;
  shortcuts: boolean;
  webInspector: boolean;
  injectDom: boolean;
}
