import type { BoardModes } from '$Types/ChessStructs';

/** The front of a puzzle card. Study is the same puzzle with both sides played by the user. */
export const isPuzzleMode = (mode: BoardModes) => mode === 'Puzzle' || mode === 'Study';
