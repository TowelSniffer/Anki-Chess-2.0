// The chapters of a note: in the PGN editor, where they are changed and saved, and in review.
import { test, expect, type Page } from '@playwright/test';
import { REQUIRED_BRIDGE_VERSION } from '../../src/anki/addon';
import { openCard, play, showBack, store, turnEngineOn, type CardOptions } from '../support/card';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const chapter = (section: string, name: string, moves: string, tags = '') =>
  `[StudyName "${section}"]\n[ChapterName "${name}"]\n${tags}\n${moves} *`;
const card = (name: string, moves = '1. e4 e5') => chapter('Flashcards', name, moves);
const context = (name: string, moves = '1. d4 d5') => chapter('Study', name, moves);
const study = (...chapters: string[]) => chapters.join('\n\n');

interface Note {
  isCloze?: boolean;
  /** Opened on a note that exists, rather than to make a new one */
  isSaved?: boolean;
}

/** The add-on's PGN editor, in the dev server */
async function openEditor(
  page: Page,
  pgn: string,
  { isCloze = false, isSaved = true }: Note = {},
  options: CardOptions = {},
) {
  await page.route('**/?review', async (route) => {
    const body = await (await route.fetch()).text();
    await route.fulfill({
      contentType: 'text/html',
      body: body.replace('id="chessRs-root"', 'id="chessRs-root" data-mode="pgn-editor"'),
    });
  });
  await page.addInitScript(
    ([pgn, isCloze, isSaved, bridge]) => {
      const w = window as any;
      w.ANKI_CHESS_BRIDGE_VERSION = bridge;
      w.__EDITOR_PGN__ = pgn;
      w.__ANKI_DECKS__ = ['Deck'];
      w.__ANKI_NOTE_TYPES__ = ['Chess'];
      w.__ANKI_MODELS_INFO__ = [{ name: 'Chess', isCloze, hasPgn: true }];
      if (isSaved)
        w.__EDITOR_NOTE__ = {
          id: 1,
          mod: 1,
          isCloze,
          deck: 'Deck',
          noteType: 'Chess',
          clozeField: '',
        };
      w.sent = [];
      w.pycmd = (message: string) => w.sent.push(message);
    },
    [pgn, isCloze, isSaved, REQUIRED_BRIDGE_VERSION] as const,
  );
  page.on('dialog', (dialog) => dialog.accept());
  await openCard(page, options);
}

/** Runs something on the game store: `g` */
const run = (page: Page, code: string) =>
  page.evaluate((code) => new Function('g', code)((window as any).gameStore), code);
const row = (page: Page, name: string) =>
  page
    .locator('#editor-sidebar .game-item')
    .filter({ has: page.locator(`.title:text-is("${name}")`) });
const rowButton = (page: Page, name: string, title: string) =>
  row(page, name)
    .locator('button.action-btn')
    .and(page.locator(`[title="${title}"]`));
/** The sidebar: "*Name" for the open one, cards before the bar */
const sidebar = (page: Page) =>
  page.evaluate(() => {
    const names = (items: Element[]) =>
      items
        .map(
          (el) =>
            (el.classList.contains('active') ? '*' : '') +
            el.querySelector('.title')!.textContent!.trim(),
        )
        .join(' ');
    const all = [...document.querySelectorAll('#editor-sidebar .game-item')];
    const isCard = (el: Element) =>
      !(
        el.compareDocumentPosition(
          [...document.querySelectorAll('#editor-sidebar .section-divider')].find(
            (d) => !/^Flashcards?$/.test(d.textContent!.trim()),
          )!,
        ) & Node.DOCUMENT_POSITION_PRECEDING
      );
    return `${names(all.filter(isCard))} | ${names(all.filter((el) => !isCard(el)))}`;
  });
/** What Save sends to Anki: each chapter as "section/name: moves", after the card pointer */
async function saved(page: Page) {
  await page.locator('.export-panel .add-btn').click();
  return page.evaluate(() => {
    const message = (window as any).sent.findLast((m: string) => /pgnData/.test(m));
    const { pgnData } = JSON.parse(message.slice(message.indexOf('{')));
    const tag = (pgn: string, name: string) =>
      pgn.match(new RegExp(`\\[${name} "([^"]*)"\\]`))?.[1] ?? '';
    const pointer = tag(pgnData, 'StartChapter') || tag(pgnData, 'ClozeMap');
    const games = (pgnData as string).split(/(?<=\*)\n\n(?=\[)/);
    return [
      pointer,
      ...games.map((game) => {
        const moves = game
          .replace(/\[[^\]]*\]\n?/g, '')
          .replace(/\{[^}]*\}/g, '')
          .replace(/\*$/, '')
          .replace(/\s+/g, ' ')
          .trim();
        return `${tag(game, 'StudyName')}/${tag(game, 'ChapterName')}: ${moves}`;
      }),
    ];
  });
}

test.describe('editing', () => {
  test('moves and comments are kept when switching, and saved', async ({ page }) => {
    await openEditor(page, study(card('A'), context('B')));
    await run(page, 'g.last()');
    await play(page, 'g1', 'f3');
    await row(page, 'B').click();
    await expect.poll(() => sidebar(page)).toBe('A | *B');
    await play(page, 'c2', 'c4');
    await run(page, 'g.setMoveComment([0], "odd")');
    await row(page, 'A').click();
    expect(await store(page, 'currentPathKey')).toBe('2'); // where it was left
    expect(await saved(page)).toEqual(
      ['0', 'Flashcards/A: 1. e4 e5 2. Nf3', 'Study/B: 1. d4 (1. c4) 1... d5'].map((x) =>
        expect.stringContaining(x.split(' (')[0]),
      ),
    );
    expect(await run(page, 'return g.chapters.toPgn()')).toContain('odd');
  });

  test('a chapter that is left shows its new position in the sidebar', async ({ page }) => {
    await openEditor(page, study(card('A'), context('B', '')));
    await row(page, 'B').click();
    await play(page, 'e2', 'e4');
    await row(page, 'A').click();
    await expect
      .poll(() =>
        row(page, 'B').evaluate((el) =>
          [...el.querySelectorAll('piece.white.pawn')].map((p: any) => p.cgKey),
        ),
      )
      .toContain('e4');
  });

  test('a chapter that cannot be read is not overwritten', async ({ page }) => {
    await openEditor(
      page,
      study(card('A'), context('bad', '1. d4 d5 2. Ke5 Nc6'), context('worse', '1. d4 (((')),
    );
    for (const name of ['bad', 'worse', 'A']) {
      await row(page, name).click();
      await page
        .getByRole('button', { name: 'Dismiss' })
        .click({ timeout: 1000 })
        .catch(() => {});
    }
    const pgn = (await run(page, 'return g.chapters.toPgn()')) as string;
    expect(pgn).toContain('1. d4 d5 2. Ke5 Nc6');
    expect(pgn).toContain('1. d4 (((');
    expect(await sidebar(page)).toBe('*A | bad worse');
  });

  test('a note that is only a position stays an engine card', async ({ page }) => {
    await openEditor(page, '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    await expect(row(page, 'Card').getByText('Engine Card')).toBeVisible();
    await expect.poll(() => store(page, 'fen')).toBe('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    expect(await saved(page)).toEqual(['0', 'Flashcards/: ']);
    const pgn = await run(page, 'return g.chapters.toPgn()');
    expect(pgn).toContain('[EngineCard "true"]');
    expect(pgn).toContain('[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]');
  });

  test('renaming, also without any tags to begin with', async ({ page }) => {
    await openEditor(page, '1. e4 e5 *');
    await row(page, 'Card').locator('button[title="Rename Chapter"]').click();
    await page.keyboard.press('Control+Backspace');
    await page.keyboard.type('12');
    await page.keyboard.press('Enter');
    await expect.poll(() => sidebar(page)).toBe('*12 | ');
    expect(await saved(page)).toEqual(['0', 'Flashcards/12: 1. e4 e5']);
  });

  test('names that look like numbers or "true"', async ({ page }) => {
    await openEditor(page, study(card('1'), context('true'), context('2024.01.01')));
    await row(page, 'true').click();
    await row(page, '2024.01.01').click();
    expect(await sidebar(page)).toBe('1 | true *2024.01.01');
    expect((await saved(page)).map((x) => x.split(':')[0])).toEqual([
      '0',
      'Flashcards/1',
      'Study/true',
      'Study/2024.01.01',
    ]);
  });

  test('the engine follows to the next chapter', async ({ page }) => {
    await openEditor(
      page,
      study(card('A'), context('B', '1. d4')),
      {},
      { engine: [{ score: 'cp 35', pv: 'd2d4' }] },
    );
    await turnEngineOn(page);
    const looksAt = () =>
      page.evaluate(() =>
        (window as any).engineLog.findLast((c: string) => c.startsWith('position')),
      );
    await run(page, 'g.pgnPath = [0]');
    await expect.poll(looksAt).toContain('e2e4');
    await row(page, 'B').click();
    await run(page, 'g.pgnPath = [0]');
    await expect.poll(looksAt).toContain('d2d4');
    await row(page, 'A').click(); // from first move to first move
    await expect.poll(looksAt).toContain('e2e4');
  });
});

test.describe('a Basic note has one flashcard', () => {
  test('choosing another: the open one makes way', async ({ page }) => {
    await openEditor(page, study(card('A'), context('B')));
    await rowButton(page, 'B', 'Set as Flashcard').click();
    await expect.poll(() => sidebar(page)).toBe('B | *A');
    await row(page, 'B').click();
    await row(page, 'A').click();
    await expect.poll(() => sidebar(page)).toBe('B | *A');
    expect(await saved(page)).toEqual(['1', 'Study/A: 1. e4 e5', 'Flashcards/B: 1. d4 d5']);
  });

  test('none yet: the first that can be one', async ({ page }) => {
    const illegal = chapter('Study', 'X', '', '[FEN "8/8/8/8/8/8/8/K7 w - - 0 1"]\n[SetUp "1"]\n');
    await openEditor(page, study(illegal, context('A'), context('B')));
    await expect.poll(() => sidebar(page)).toBe('A | *X B');
  });

  test('two of them, or an illegal one', async ({ page }) => {
    const illegal = chapter(
      'Flashcards',
      'X',
      '',
      '[FEN "8/8/8/8/8/8/8/K7 w - - 0 1"]\n[SetUp "1"]\n',
    );
    await openEditor(page, study(illegal, card('A'), card('B'), context('C')));
    await expect.poll(() => sidebar(page)).toBe('A | *X B C');
  });
});

test.describe('a Cloze note', () => {
  const note = `[ClozeMap "1:0,3:1"]\n${study(card('A'), card('B', '1. c4 c5'), context('C'), context('D', '1. f4'))}`;

  test('cards keep their number, new ones get one never used', async ({ page }) => {
    await openEditor(page, note, { isCloze: true });
    await rowButton(page, 'B', 'Move Up').click();
    await rowButton(page, 'D', 'Move to Flashcards').click();
    await expect.poll(() => sidebar(page)).toBe('B *A D | C');
    expect(await saved(page)).toEqual([
      '1:1,3:0,4:2',
      'Flashcards/B: 1. c4 c5',
      'Flashcards/A: 1. e4 e5',
      'Flashcards/D: 1. f4',
      'Study/C: 1. d4 d5',
    ]);
  });

  test('a new note is numbered from top to bottom', async ({ page }) => {
    await openEditor(page, study(card('A'), card('B', '1. c4 c5'), context('C')), {
      isCloze: true,
      isSaved: false,
    });
    await rowButton(page, 'B', 'Move Up').click();
    await rowButton(page, 'C', 'Move to Flashcards').click();
    expect((await saved(page))[0]).toBe('1:0,2:1,3:2');
  });

  test('deleting: back to the chapter that was open before', async ({ page }) => {
    await openEditor(page, note, { isCloze: true });
    await row(page, 'C').click();
    await row(page, 'B').click();
    await rowButton(page, 'B', 'Delete Chapter').click();
    await expect.poll(() => sidebar(page)).toBe('A | *C D');
    await rowButton(page, 'A', 'Delete Chapter').click();
    await expect.poll(() => sidebar(page)).toBe(' | *C D');
    await rowButton(page, 'D', 'Move to Flashcards').click();
    expect((await saved(page))[0]).toBe('4:1');
  });

  test('a chapter from a position, and from a move', async ({ page }) => {
    await openEditor(page, note, { isCloze: true });
    await row(page, 'C').click();
    for (const withMove of [false, true]) {
      await run(page, `g.chapters.addFromMove(g.getMoveByPath([0]), ${withMove})`);
      expect(await store(page, 'currentPathKey')).toBe(withMove ? '0' : '');
      if (withMove) continue;
      await play(page, 'd7', 'd5'); // a card needs a move
      await row(page, 'C').last().click();
    }
    expect((await saved(page))[0]).toBe('1:0,3:1,4:2,5:3');
  });

  test('the study name, for context chapters only', async ({ page }) => {
    await openEditor(page, note, { isCloze: true });
    await row(page, 'C').click();
    await page.locator('button[title="Rename Study"]').click();
    await page.keyboard.press('Control+Backspace');
    await page.keyboard.type('New');
    await page.keyboard.press('Enter');
    expect((await saved(page)).slice(1).map((x) => x.split('/')[0])).toEqual([
      'Flashcards',
      'Flashcards',
      'New',
      'New',
    ]);
  });
});

test.describe('in review', () => {
  const setUp = (name: string, fen: string, moves: string) =>
    `[Event "${name}"]\n[FEN "${fen}"]\n[SetUp "1"]\n\n${moves} *`;
  const two = study(
    setUp('one', '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', '1. e4 Kd7'),
    setUp('two', '6k1/8/8/8/8/8/P7/K7 w - - 0 1', '1. a4 Kf7'),
  );
  const open = (page: Page, index: number) => run(page, `g.chapters.open(${index})`);

  test('moves tried on the back are kept, with those from the front', async ({ page }) => {
    await openCard(page, { boardMode: 'Puzzle', pgn: two });
    await play(page, 'e1', 'd1');
    await page.waitForTimeout(600);
    await showBack(page);
    await play(page, 'e1', 'f1');
    await expect.poll(() => store(page, 'currentPathKey')).toBe('0,v,1,0');
    await open(page, 1);
    await open(page, 0);
    const first = (await run(
      page,
      'return [g.rootGame.moves[0], ...g.rootGame.moves[0].variations.map((v) => v[0])].map((m) => m.san)',
    )) as string[];
    expect(first.sort()).toEqual(['Kd1', 'Kf1', 'e4']);
  });

  // Castling has no mirror image, so a chapter it can happen in is shown as it is
  for (const mirrorState of ['original_mirror', 'invert', 'invert_mirror'] as const)
    test(`from a mirrored card to a game with castling (${mirrorState})`, async ({ page }) => {
      const game = '[Event "game"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 *';
      await openCard(page, { boardMode: 'Puzzle', pgn: study(two, game), mirrorState });
      await showBack(page);
      const fen = await store(page, 'fen');
      await open(page, 2);
      expect(await store(page, 'parseError')).toBeNull();
      await run(page, 'g.last()');
      expect(await store(page, 'fen')).toContain(
        'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1',
      );
      await open(page, 1); // can't castle: mirrored, like the card
      expect(await store(page, 'startFen')).not.toBe('6k1/8/8/8/8/8/P7/K7 w - - 0 1');
      await open(page, 0);
      expect(await store(page, 'fen')).toBe(fen);
    });

  for (const mirrorState of ['original_mirror', 'invert'] as const)
    test(`a mirrored card stays as it was (${mirrorState})`, async ({ page }) => {
      await openCard(page, { boardMode: 'Puzzle', pgn: two, mirrorState });
      await showBack(page);
      const fen = await store(page, 'fen');
      await open(page, 1);
      await open(page, 0);
      expect(await store(page, 'fen')).toBe(fen);
    });
});
