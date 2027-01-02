import { DEFAULT_POSITION, type Move } from 'chess.js';
import { SvelteMap } from 'svelte/reactivity';
import type { CustomPgnGame, CustomPgnMove, PgnPath } from '$Types/ChessStructs';
import type { PgnShapes } from '$features/board/arrows';
import { openPosition } from '$features/chessJs/positions';
import { addMoveToPgn, augmentPgnTree } from '$features/pgn/augmentPgn';
import { navigateNextMove, navigatePrevMove } from '$features/pgn/pgnNavigate';
import {
  makeMainLine,
  pathsOf,
  promoteVariation,
  removeFrom,
  setGameComment,
} from '$features/pgn/treeEdits';

/**
 * The game on the board, with all its moves and variations. Every change to them goes through
 * here. Which move is open is up to GameStore.
 *
 * Changing the order of the moves moves them to other paths. Those methods are given the path
 * that is open and answer where it is now: at the same move, or where that one is gone, the last
 * one before it that is left.
 */
export class MoveTree {
  #game = $state<CustomPgnGame>();
  #byPath = new SvelteMap<string, CustomPgnMove>();

  // --- Reading ---

  /** Its tags and game comment can be changed directly */
  get game() {
    return this.#game;
  }

  get startFen(): string {
    return this.#game?.tags?.FEN ?? DEFAULT_POSITION;
  }

  get(path: PgnPath): CustomPgnMove | null {
    return this.#byPath.get(path.join(',')) ?? null;
  }

  has(path: PgnPath): boolean {
    return this.#byPath.has(path.join(','));
  }

  /** The end of the line a move is in */
  lastOf(path: PgnPath): PgnPath {
    let last = path;
    for (let next = navigateNextMove(last); this.has(next); next = navigateNextMove(next))
      last = next;
    return last;
  }

  // --- Opening ---

  /** Opens a game as it was parsed. Throws at a move that isn't legal, leaving the last game. */
  load(game: CustomPgnGame) {
    // Before it becomes state, which would make going through a large tree slow
    augmentPgnTree(game.moves, [], openPosition(game.tags?.FEN ?? DEFAULT_POSITION), new Map());
    this.open(game);
  }

  /** Opens a game whose moves come from a tree like this one */
  open(game: CustomPgnGame) {
    this.#game = game;
    this.#mapMoves();
  }

  close() {
    this.#game = undefined;
    this.#byPath.clear();
  }

  // --- Moves ---

  /** Adds a move after another, as a variation when one was played there already */
  add(move: Move, after: PgnPath): PgnPath {
    return addMoveToPgn(move, after, this.#byPath, this.#game!.moves, openPosition(move.after));
  }

  /** Adds a move unless it is there already */
  addOnce(move: Move, after: PgnPath): CustomPgnMove {
    const next = this.get(navigateNextMove(after));
    const known = [next, ...(next?.variations ?? []).map((line) => line[0])];
    return known.find((m) => m?.san === move.san) ?? this.get(this.add(move, after))!;
  }

  /** Removes a move and everything after it */
  remove(path: PgnPath, open: PgnPath): PgnPath {
    return this.#rearrange(open, (game) => removeFrom(game.moves, path));
  }

  /** Moves the variation a move is in one place up */
  promote(path: PgnPath, open: PgnPath): PgnPath {
    return this.#rearrange(open, (game) => promoteVariation(game.moves, path));
  }

  /** Swaps the variation a move is in with the line it branches off */
  makeMainLine(path: PgnPath, open: PgnPath): PgnPath {
    return this.#rearrange(open, (game) => makeMainLine(game, path));
  }

  /** Works out again what each move holds about its place in the tree, after changes to it */
  refresh() {
    if (!this.#game) return;
    const moves = $state.snapshot(this.#game.moves) as CustomPgnMove[];
    augmentPgnTree(moves, [], openPosition(this.startFen), new Map());
    this.#game.moves = moves;
    this.#mapMoves();
  }

  // --- What is written and drawn on them ---

  /** An empty text removes the comment, here and below */
  setGameComment(text: string) {
    if (this.#game) setGameComment(this.#game, text);
  }

  /** The comment before the first move of a variation */
  setLineComment(path: PgnPath, text: string) {
    const move = this.get(path);
    if (!move) return;
    if (text) move.commentMove = text;
    else delete move.commentMove;
  }

  setMoveComment(path: PgnPath, text: string) {
    const move = this.get(path);
    if (!move) return;
    if (text) move.commentAfter = text;
    else delete move.commentAfter;
  }

  setNags(path: PgnPath, nags: string[]) {
    const move = this.get(path);
    if (move) move.nag = nags;
  }

  /** At the start of the game they belong to the game comment */
  setShapes(path: PgnPath, { colorArrows, colorFields }: PgnShapes) {
    const move = this.get(path);
    if (move) move.commentDiag = { ...move.commentDiag, colorArrows, colorFields };
    else if (this.#game && !path.length) {
      this.#game.gameComment = { ...this.#game.gameComment, colorArrows, colorFields };
    }
  }

  // --- Private ---

  #rearrange(open: PgnPath, change: (game: CustomPgnGame) => void): PgnPath {
    if (!this.#game) return open;
    // The open move and those that lead to it, last one first
    const way: CustomPgnMove[] = [];
    for (let path = open; path.length; path = navigatePrevMove(path)) {
      const move = this.get(path);
      if (move) way.push(move);
    }

    change(this.#game);

    const paths = pathsOf(this.#game.moves);
    const left = way.find((move) => paths.has(move));
    this.refresh();
    return left ? paths.get(left)! : [];
  }

  #mapMoves() {
    this.#byPath.clear();
    for (const [move, path] of pathsOf(this.#game!.moves)) this.#byPath.set(path.join(','), move);
  }
}
