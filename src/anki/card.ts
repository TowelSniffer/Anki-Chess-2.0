import type { BoardModes } from '$Types/ChessStructs';
import { devBoardMode, devPgn, devText } from '$utils/configs/defaults';
import { getPgnTagValue } from '$features/pgn/pgnParsing';
import { cardAnchor } from './pageData';

/** Reads the card Anki has just put on the page (templates/front.html and back.html) */

export interface Card {
  rawPgn: string;
  boardMode: BoardModes;
  userText: string;
  chapterIdx: number;
  /** Changes for every question shown, also between cards that are otherwise the same */
  cardKey: number;
  isAnswerSide: boolean;
}

export function readCard(): Card {
  const pgnDiv = document.getElementById('anki-pgn');
  const rawPgn: string = pgnDiv ? pgnDiv.textContent.trim() : devPgn;
  const isAnswerSide = !!document.getElementById('chessRs-isAnswer');

  // Every question shown is a new card to play, even when nothing else differs from the last
  // one: sibling cards of a note (Card 1, Card 2...) share the PGN and the chapter. The answer
  // side re-runs the bundle for the same card, so it keeps the key.
  if (!isAnswerSide) window.__CHESS_CARD_KEY__ = (window.__CHESS_CARD_KEY__ ?? 0) + 1;

  window.cId = document.querySelector('.cloze')?.getAttribute('data-ordinal') || null;

  return {
    rawPgn,
    boardMode: readBoardMode(isAnswerSide),
    userText: import.meta.env.DEV
      ? devText
      : (document.getElementById('anki-textField')?.innerHTML ?? ''),
    chapterIdx: resolveChapterIdx(rawPgn),
    cardKey: window.__CHESS_CARD_KEY__ ?? 1,
    isAnswerSide,
  };
}

function readBoardMode(isAnswerSide: boolean): BoardModes {
  if (import.meta.env.DEV) return devBoardMode;
  if (isAnswerSide) return 'Viewer';
  return cardAnchor()?.getAttribute('data-boardMode') as BoardModes;
}

/**
 * Works out which chapter the current card should open on.
 * 1. [StartChapter "n"] (Basic notes)
 * 2. [ClozeMap "ord:idx,..."] (Cloze notes), using the active cloze's ordinal
 * 3. The active cloze's content (legacy cards without tags)
 */
export function resolveChapterIdx(pgnContent: string): number {
  const cIdEl = document.querySelector('.cloze');
  const clData = cIdEl?.getAttribute('data-cloze') || (cIdEl as HTMLElement | null)?.innerText;

  const startChapterTag = getPgnTagValue(pgnContent, 'StartChapter');
  if (startChapterTag) {
    const parsed = parseInt(String(startChapterTag).trim(), 10);
    return isNaN(parsed) ? 0 : parsed;
  }

  const clozeMapTag = getPgnTagValue(pgnContent, 'ClozeMap');
  if (clozeMapTag) {
    // Prefer the active cloze's data-ordinal: it's part of the new card's HTML, whereas Anki
    // desktop only updates body.className (card1, card2...) after card scripts have run, so on a
    // sibling card from the same note the class still belongs to the previous card.
    const domOrd = cIdEl?.getAttribute('data-ordinal');
    const classOrd = document.body.className.match(/card(\d+)/)?.[1];
    const cardOrd = domOrd || classOrd || '1';

    for (const pair of String(clozeMapTag).split(',')) {
      const [cOrd, idxStr] = pair.split(':');
      if (cOrd.trim() === cardOrd) {
        const parsed = parseInt(idxStr, 10);
        return isNaN(parsed) ? 0 : parsed;
      }
    }
    return 0;
  }

  if (clData && clData !== '[...]') {
    const parsed = parseInt(clData.trim(), 10);
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}
