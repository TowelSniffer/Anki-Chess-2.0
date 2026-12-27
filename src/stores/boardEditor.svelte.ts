import type { Api } from '@lichess-org/chessground/api';
import type { Key, Piece } from '@lichess-org/chessground/types';
import { DEFAULT_POSITION } from 'chess.js';
import { castlingRights, openPosition } from '$features/chessJs/positions';

/** 'move' drags pieces around; 'erase' and a piece act on the squares clicked or dragged over */
export type BoardTool = 'move' | 'erase' | Piece;

const EMPTY_BOARD = '8/8/8/8/8/8/8/8 w - - 0 1';

/** A position being set up on the board. Nothing reaches the chapter until it is applied. */
export class BoardEditor {
  tool = $state<BoardTool>('move');
  turn = $state<'w' | 'b'>('w');
  /** Castling rights asked for; only those the kings and rooks allow count (see castling) */
  wantedCastling = $state('KQkq');
  placement = $state('');
  /** En passant square and move counters: kept from a FEN until the position is changed */
  #rest = $state('- 0 1');
  #getBoard: () => Api | undefined;

  constructor(fen: string, getBoard: () => Api | undefined) {
    this.#getBoard = getBoard;
    this.#read(fen);
  }

  get possibleCastling(): string {
    return castlingRights(this.placement, 'KQkq');
  }

  get castling(): string {
    return castlingRights(this.placement, this.wantedCastling);
  }

  get fen(): string {
    return `${this.placement} ${this.turn} ${this.castling || '-'} ${this.#rest}`;
  }

  #read(fen: string) {
    const [placement, turn, castling = '-', ep = '-', half = '0', full = '1'] = fen.trim().split(/\s+/);
    this.placement = placement;
    this.turn = turn === 'b' ? 'b' : 'w';
    this.wantedCastling = castling.replace(/[^KQkq]/g, '');
    this.#rest = `${ep} ${half} ${full}`;
  }

  /** Shows a FEN on the board. Returns false when it can't be read. */
  load(fen: string): boolean {
    try {
      openPosition(fen);
    } catch {
      return false;
    }
    this.#read(fen);
    this.#getBoard()?.set({ fen: this.placement });
    return true;
  }

  clear() {
    this.load(EMPTY_BOARD);
    this.wantedCastling = 'KQkq'; // offered again once kings and rooks are placed
  }

  setStart() {
    this.load(DEFAULT_POSITION);
  }

  setTurn(turn: 'w' | 'b') {
    if (turn === this.turn) return;
    this.turn = turn;
    this.#rest = '- 0 1';
  }

  toggleCastling(right: string) {
    this.wantedCastling = this.wantedCastling.includes(right)
      ? this.wantedCastling.replace(right, '')
      : this.wantedCastling + right;
  }

  /** Reads the pieces back after they were changed on the board */
  syncFromBoard = () => {
    const placement = this.#getBoard()?.getFen();
    if (!placement || placement === this.placement) return;
    this.placement = placement;
    this.#rest = '- 0 1';
  };

  /**
   * Makes the piece and erase tools draw on the board. Listens ahead of the board's own
   * handlers, which would pick up the piece instead. Right click always erases.
   */
  attach(board: HTMLElement): () => void {
    let stroke: Piece | 'erase' | null = null;

    const keyAt = (e: MouseEvent | TouchEvent): Key | undefined => {
      const point = 'touches' in e ? e.touches[0] : e;
      return point && this.#getBoard()?.getKeyAtDomPos([point.clientX, point.clientY]);
    };
    const draw = (key: Key | undefined) => {
      if (!key || !stroke) return;
      this.#getBoard()?.setPieces(new Map([[key, stroke === 'erase' ? undefined : stroke]]));
      this.syncFromBoard();
    };

    const start = (e: MouseEvent | TouchEvent) => {
      const rightClick = 'button' in e && e.button === 2;
      if ('button' in e && e.button !== 0 && !rightClick) return;
      const tool = rightClick ? 'erase' : this.tool;
      if (tool === 'move') return;
      const key = keyAt(e);
      if (!key) return;
      e.preventDefault();
      e.stopPropagation();
      const there = this.#getBoard()?.state.pieces.get(key);
      // Placing a piece on its twin takes it away
      const same = tool !== 'erase' && there?.role === tool.role && there.color === tool.color;
      stroke = same ? 'erase' : tool;
      draw(key);
    };
    const move = (e: MouseEvent | TouchEvent) => {
      if (stroke) draw(keyAt(e));
    };
    const end = () => (stroke = null);
    const noMenu = (e: Event) => e.preventDefault();

    const capture = { capture: true, passive: false };
    board.addEventListener('mousedown', start, capture);
    board.addEventListener('touchstart', start, capture);
    board.addEventListener('contextmenu', noMenu);
    document.addEventListener('mousemove', move);
    document.addEventListener('touchmove', move);
    document.addEventListener('mouseup', end);
    document.addEventListener('touchend', end);
    return () => {
      board.removeEventListener('mousedown', start, capture);
      board.removeEventListener('touchstart', start, capture);
      board.removeEventListener('contextmenu', noMenu);
      document.removeEventListener('mousemove', move);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('mouseup', end);
      document.removeEventListener('touchend', end);
    };
  }
}
