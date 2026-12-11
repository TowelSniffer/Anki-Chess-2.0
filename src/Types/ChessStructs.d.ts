import type { Square } from 'chess.js';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { PgnMove, GameComment, PgnGame } from '@mliebelt/pgn-types';

export type PuzzleScored = 'perfect' | 'pass' | 'fail' | 'draw' | null;

/**
 * Mlieberts promotion is uppercase. Gotten from san (ie dxc8=N)
 * chess.js promotion is lower case
 */
export type SanPromotions = 'Q' | 'N' | 'R' | 'B';
export type ChessJsPromotions = 'q' | 'n' | 'r' | 'b';

export type BoardModes = 'Viewer' | 'Puzzle' | 'Study' | 'AI';
export type DrawTypes =
  | 'Draw: Stalemate'
  | 'Draw: Threefold Repetition'
  | 'Draw: Fifty Moves'
  | 'Draw: Insufficient Material'
  | 'Draw: By Agreement';
export type ResultTypes = DrawTypes | undefined;
export type PgnPath = (number | 'v')[];

export type CustomShapeBrushes =
  | 'stockfish'
  | 'stockfishAlt'
  | 'mainLine'
  | 'goodLine'
  | 'inacLine'
  | 'altLine'
  | 'blunderLine'

export type CustomShape = Omit<DrawShape, 'brush' | 'orig' | 'dest'> & {
  orig: Square;
  dest?: Square;
  san?: string;
  brush?: CustomShapeBrushes | string;
};

export type CustomDiags = '_Draw_Type' | '_Opening';
export type CustomGameComment = GameComment & {
  _Draw_Type?: string;
  _Opening?: string;
};

export type CustomPgnMove = Omit<
  PgnMove,
  'variations' | 'moveNumber' | 'drawOffer' | 'commentDiag'
> & {
  before: string;
  after: string;
  from: Square;
  to: Square;
  flags: string;
  san: string;
  promotion: SanPromotions | undefined;
  drawOffer?: boolean;
  moveNumber: number;
  commentDiag: CustomGameComment;
  pgnPath: PgnPath;
  variations: CustomPgnMove[][];
  historySan: string;
  historyUci: string;
  isCheck: boolean;
  isGameOver: boolean;
  isCheckmate: boolean;
  isDraw: boolean;
  isStalemate: boolean;
  isThreefoldRepetition: boolean;
  isDrawByFiftyMoves: boolean;
  isInsufficientMaterial: boolean;
};

/**
 * Parsed PGN tags: the standard tags from pgn-types plus any custom ones
 * (StudyName, ChapterName, ClozeMap, StartChapter...), which can be indexed by string.
 */
export type CustomTags = Partial<NonNullable<PgnGame['tags']>> & Record<string, any>;

export type CustomPgnGame = Omit<PgnGame, 'moves' | 'tags'> & {
  moves: CustomPgnMove[];
  tags?: CustomTags;
};

// Map context for each pgn line
export type LineTraversalContext = {
  positionFrequency: Map<string, number>; // Log Fens for draw logic
  resultDiags: ResultTypes[]; // Track Result For Each Line
};
