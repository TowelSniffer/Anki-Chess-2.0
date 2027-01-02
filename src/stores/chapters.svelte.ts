import { DEFAULT_POSITION } from 'chess.js';
import { untrack } from 'svelte';
import type { CustomPgnMove } from '$Types/ChessStructs';
import type { GameStore } from './gameStore.svelte';
import { editedNote, isEditorPage, saveTargets } from '$anki/pageData';
import { openPosition } from '$features/chessJs/positions';
import { buildMovePgn, buildPositionPgn } from '$features/pgn/buildPgn';
import {
  arrangeChapters,
  derivePlaylistMeta,
  ENGINE_CARD_TAG,
  FLASHCARD_SECTION,
  isEngineChapter,
  joinPlaylistPgn,
  parseMultiPgn,
  pgnHasMoves,
  placeChapter,
  readClozeMap,
  studyNameOf,
  type PlaylistItem,
} from '$features/pgn/pgnMulti';
import { fenToPgn, isFen, setPgnTag } from '$features/pgn/pgnParsing';

const isCard = (item: PlaylistItem) => item.section === FLASHCARD_SECTION;

/**
 * The chapters of the card, or of the note in the PGN editor.
 *
 * The open chapter exists twice: here as text, and on the board as a game that is being changed.
 * While it is open the board has the latest moves, which save() writes back here. Its name and
 * section are kept the same on both sides, whichever side they are changed on (see #commit and
 * readTags).
 */
export class Chapters {
  /** Replaced as a whole on every change, never changed in place */
  items = $state.raw<PlaylistItem[]>([]);
  /** Which one is on the board. -1 only while another takes its place. */
  activeIndex = $state(0);

  /** Cloze numbers the note had when it was loaded: any missing at save are cards to delete */
  loadedCardOrds: number[] = [];

  #store: GameStore;
  #isCloze = $state(isClozeAtFirst());
  /** Highest cloze number this note has used; new cards are numbered above it */
  #cardOrdHighWater = 0;
  #isFirstLoad = true;
  /** The chapter that was open before the current one */
  #previousId: string | null = null;

  constructor(store: GameStore) {
    this.#store = store;
    // The tags can also be edited directly
    $effect(() => this.readTags());
  }

  // --- Reading ---

  get active(): PlaylistItem | undefined {
    return this.items[this.activeIndex];
  }

  /** What the chapters that aren't flashcards are called together */
  get studyName(): string {
    return studyNameOf(this.items);
  }

  /** Whether the editor is making a Cloze note, with a card for each flashcard chapter */
  get isCloze() {
    return this.#isCloze;
  }

  set isCloze(isCloze: boolean) {
    if (isCloze === this.#isCloze) return;
    this.#isCloze = isCloze;
    this.#commit(this.items);
  }

  isEngineCard(index: number): boolean {
    if (this.#isOnBoard(index)) return this.#store.isEngineCard;
    return isEngineChapter(this.items[index]?.pgn ?? '');
  }

  /** True when a chapter has nothing to play: no moves, and not an engine card */
  isBlank(index: number): boolean {
    if (!this.items[index]) return true;
    if (this.isEngineCard(index)) return false;
    if (this.#isOnBoard(index)) return this.#store.rootGame!.moves.length === 0;
    return !pgnHasMoves(this.items[index].pgn);
  }

  /** How many flashcards have nothing to play */
  get blankCardCount(): number {
    return this.items.filter((item, index) => isCard(item) && this.isBlank(index)).length;
  }

  /** All chapters as one PGN, with every edit. This is what goes back to the note. */
  toPgn(): string {
    this.save();
    return joinPlaylistPgn(this.items);
  }

  // --- Opening ---

  /** Replaces all chapters, and opens one of them */
  load(rawPgn: string, index = 0) {
    // What the editor opens with is the note's own text, if it edits one
    const note = this.#isFirstLoad ? editedNote() : undefined;
    this.#isFirstLoad = false;

    let text = rawPgn.trim() || '*';
    if (isFen(text)) {
      text = fenToPgn(text);
      // A card that is just a FEN is an engine card. In the editor it can also be typed or
      // pasted, to start a new game.
      if (!isEditorPage() || note) text = setPgnTag(text, ENGINE_CARD_TAG, 'true');
    }
    const items = parseMultiPgn(text);

    // Give each flashcard its Anki cloze number. Only a whole note has these; chapters added
    // later are numbered by arrangeChapters. Older notes have them in the cloze field.
    const clozeMap = readClozeMap(rawPgn, note?.clozeField);
    for (const [ord, idx] of clozeMap) if (items[idx]) items[idx].cardOrd = ord;
    this.loadedCardOrds = [...clozeMap.keys()].filter((ord) => items[clozeMap.get(ord)!]);
    this.#cardOrdHighWater = Math.max(0, ...this.loadedCardOrds);

    this.#previousId = null;
    this.#commit(items, null);
    this.activeIndex = Math.min(Math.max(0, index), items.length - 1);
    // A card shown again after a page reload opens where it was left
    this.#store.showChapter(this.active!, this.#store.pgnPath);
  }

  /** Opens another chapter. The one on the board keeps its edits and its place. */
  open(index: number) {
    if (!this.items[index] || index === this.activeIndex) return;
    this.save();
    if (this.active) this.#previousId = this.active.id;
    this.activeIndex = index;
    this.#store.showChapter(this.active!, this.active!.curPath);
  }

  /** Back to the chapter that was open before. Again flips between the two, like Alt+Tab. */
  openPrevious() {
    this.open(this.items.findIndex((item) => item.id === this.#previousId));
  }

  /** Writes the game on the board back into its chapter */
  save() {
    const changes = this.#store.readBoard();
    if (changes) this.updateActive(changes);
  }

  updateActive(changes: Partial<PlaylistItem>) {
    const { active } = this;
    if (active)
      this.#commit(this.items.map((item) => (item === active ? { ...item, ...changes } : item)));
  }

  // --- Adding and removing ---

  /**
   * Adds chapters from pasted text (a FEN, or one or more PGN games) to a section and opens the
   * first. Flashcards join the end of the cards, others the end of the list.
   * Returns an error message, or null on success.
   */
  addFromText(text: string, section: string): string | null {
    let pgn = text.trim();
    if (!pgn) return 'Nothing to add.';

    // A bare FEN becomes an empty chapter starting from that position
    if (!pgn.includes('[') && /^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+\s+[wb]\b/.test(pgn)) {
      try {
        const fen = openPosition(pgn).fen();
        pgn = fen === DEFAULT_POSITION ? '*' : `[SetUp "1"]\n[FEN "${fen}"]\n\n*`;
      } catch {
        return 'That FEN is not a valid position.';
      }
    }

    const added = parseMultiPgn(pgn, section).map((item) => placeChapter(item, section));
    if (added.length === 0) return 'No game found in that text.';
    this.#insert(added, section === FLASHCARD_SECTION ? this.#endOfCards : this.items.length);
    return null;
  }

  /**
   * Makes a chapter from a move in the open one, and opens it on the position after the move.
   *  - includeMove ("Explore move"): the chapter starts one move earlier and has the move as
   *    its first move, e.g. a puzzle whose first move is played for the user (Flip PGN).
   *  - otherwise ("Explore position"): an empty chapter starting from the position after it.
   */
  addFromMove(move: CustomPgnMove, includeMove: boolean) {
    const { rootGame } = this.#store;
    if (!rootGame) return;
    // buildMovePgn marks its PGN for the editor's own loader; a chapter doesn't need that
    const pgn = includeMove
      ? buildMovePgn(rootGame, move).replace(/^\[_Flip "true"\]\n/, '')
      : buildPositionPgn(rootGame, move.after);

    let added = parseMultiPgn(pgn, FLASHCARD_SECTION);
    if (includeMove) added = added.map((item) => ({ ...item, curPath: [0] }));
    if (!this.isCloze) return this.#insert(added, this.activeIndex + 1);

    // On a Cloze note it is a new card, whatever section it was made from. It joins the end of
    // the cards, so it doesn't push in ahead of them.
    const end = this.items.some(isCard) ? this.#endOfCards : this.activeIndex + 1;
    this.#insert(
      added.map((item) => placeChapter(item, FLASHCARD_SECTION)),
      end,
    );
  }

  /** The last chapter can't be removed */
  remove(index: number) {
    const removed = this.items[index];
    if (!removed || this.items.length === 1) return;
    const isOpen = removed === this.active;
    const left = this.items.filter((item) => item !== removed);
    this.#commit(left, isOpen ? null : this.active?.id);
    if (!isOpen) return;

    // Back to the chapter that was open before (e.g. the game a card was made from), or failing
    // that the neighbouring one
    const previous = left.findIndex((item) => item.id === this.#previousId);
    this.open(previous !== -1 ? previous : Math.min(index, left.length - 1));
  }

  // --- Arranging ---

  move(from: number, to: number) {
    const moved = this.items[from];
    if (!moved || !this.items[to]) return;
    this.#commit(this.items.toSpliced(from, 1).toSpliced(to, 0, moved));
  }

  rename(index: number, title: string) {
    const renamed = this.items[index];
    this.#commit(
      this.items.map((item) =>
        item === renamed
          ? { ...item, title, pgn: setPgnTag(item.pgn, 'ChapterName', title) }
          : item,
      ),
    );
  }

  renameStudy(name: string) {
    this.#commit(this.items.map((item) => (isCard(item) ? item : placeChapter(item, name))));
  }

  /** Makes a chapter a flashcard, or no longer one */
  toggleCard(index: number) {
    const chosen = this.items[index];
    const study = this.studyName;
    if (isCard(chosen)) {
      if (!this.isCloze) return; // the only card of a Basic note: choose another instead
      return this.#commit(this.items.map((x) => (x === chosen ? placeChapter(x, study) : x)));
    }

    // It becomes the last card, rather than renumbering the others. A Basic note has only one.
    const others = this.items
      .filter((item) => item !== chosen)
      .map((item) => (isCard(item) && !this.isCloze ? placeChapter(item, study) : item));
    const lastCard = others.findLastIndex(isCard);
    const to = lastCard === -1 ? index : lastCard + 1;
    this.#commit(others.toSpliced(to, 0, placeChapter(chosen, FLASHCARD_SECTION)));
  }

  /** Takes over the name and section from the tags of the game on the board */
  readTags() {
    const tags = this.#store.rootGame?.tags;
    if (!tags || this.#store.isUnreadable) return;
    const meta = metaFromTags(tags);
    untrack(() => {
      const { active } = this;
      if (!active || (active.title === meta.title && active.section === meta.section)) return;
      this.updateActive(meta);
    });
  }

  // --- Private ---

  get #endOfCards() {
    return this.items.findLastIndex(isCard) + 1;
  }

  /** Whether the board has the latest version of a chapter */
  #isOnBoard(index: number) {
    return index === this.activeIndex && !!this.#store.rootGame && !this.#store.isUnreadable;
  }

  #insert(added: PlaylistItem[], index: number) {
    this.save();
    this.#commit(this.items.toSpliced(index, 0, ...added));
    this.open(this.items.findIndex((item) => item.id === added[0].id));
  }

  /**
   * Every change to the list ends here. In the editor the rules for the note type are applied,
   * and the game on the board is told if its chapter got another name or section.
   * activeId: the chapter on the board, or null when it is no longer one of them.
   */
  #commit(items: PlaylistItem[], activeId: string | null | undefined = this.active?.id) {
    if (isEditorPage()) {
      const arranged = arrangeChapters(items, {
        isCloze: this.isCloze,
        isNewNote: !editedNote(),
        highWater: this.#cardOrdHighWater,
      });
      items = arranged.items;
      this.#cardOrdHighWater = Math.max(this.#cardOrdHighWater, arranged.highWater);
    }
    this.items = items;
    this.activeIndex = activeId ? items.findIndex((item) => item.id === activeId) : -1;

    const { active } = this;
    const { rootGame, isUnreadable } = this.#store;
    if (!active || !rootGame || isUnreadable) return;
    const tags = (rootGame.tags ??= {});
    const meta = metaFromTags(tags);
    if (active.section !== meta.section) tags.StudyName = active.section;
    if (active.title !== meta.title) tags.ChapterName = active.title;
  }
}

/** The note type the editor starts with */
function isClozeAtFirst(): boolean {
  const { noteTypes, lastNoteTypeIndex } = saveTargets();
  return !!(editedNote() ?? noteTypes[lastNoteTypeIndex])?.isCloze;
}

const metaFromTags = (tags: Record<string, unknown>) =>
  derivePlaylistMeta((name) => {
    const value = tags[name];
    return (typeof value === 'string' && value.trim()) || null;
  });
