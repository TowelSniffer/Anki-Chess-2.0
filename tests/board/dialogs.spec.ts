// What the dialogs and settings start with each time they open, and what they follow after that.
import { test, expect, type Page } from '@playwright/test';
import { openCard, turnEngineOn } from '../support/card';
import { openEditor, run } from '../support/editor';
import defaultConfig from '../../src/anki/templates/default_config.json' with { type: 'json' };

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const select = (page: Page, label: string) =>
  page.locator('.selector-wrapper').filter({ has: page.locator('.sel-label', { hasText: new RegExp(`^${label}$`) }) });

async function choose(page: Page, label: string, option: string) {
  await select(page, label).locator('.sel-trigger').click();
  await select(page, label).getByRole('button', { name: option, exact: true }).last().click();
}

// --- Tags ---

const CHAPTERS = `[Event "One"]
[White "Ann"]
[Date "2024.01.02"]
[Opening "Mine"]

1. e4 *

[Event "Two"]
[White "Ben"]

1. d4 *`;

const openTags = async (page: Page) => {
  await page.locator('.pgn-tags').dblclick();
  await expect(page.getByText('Edit Game Tags')).toBeVisible();
};

test('the tag editor starts with the tags of the open chapter', async ({ page }) => {
  await openEditor(page, CHAPTERS);
  await openTags(page);
  await expect(page.locator('#tag-White')).toHaveValue('Ann');
  await expect(page.locator('#tag-Date')).toHaveValue('2024.01.02');
  await expect(page.locator('#tag-Opening')).toHaveValue('Mine');
  await expect(page.locator('#tag-Round')).toHaveValue('');

  await page.locator('#tag-White').fill('Dropped');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await openTags(page);
  await expect(page.locator('#tag-White')).toHaveValue('Ann');

  await page.locator('#tag-White').fill('Cat');
  await page.getByPlaceholder('New Tag Name').fill('Coach');
  await page.getByRole('button', { name: 'Add', exact: true }).last().click();
  await page.locator('#tag-Coach').fill('Dan');
  await page.locator('.btn-save').click();
  const tags = (await run(page, 'return { ...g.rootGame.tags }')) as Record<string, string>;
  expect(tags).toMatchObject({ White: 'Cat', Coach: 'Dan', Opening: 'Mine' });
});

test('the tag editor follows a chapter switched to while it is open', async ({ page }) => {
  await openEditor(page, CHAPTERS);
  await openTags(page);
  await run(page, 'g.chapters.open(1)');
  await expect(page.locator('#tag-White')).toHaveValue('Ben');
  await expect(page.locator('#tag-Opening')).toHaveCount(0);
});

// --- Build tree ---

test('Build Tree starts from the defaults each time, and keeps the rest', async ({ page }) => {
  await openCard(page, { pgn: '1. e4 e5 *', config: { batchMoveTime: 0.7 } });
  await turnEngineOn(page); // its menu is in the engine panel
  const dialog = page.getByRole('dialog', { name: 'Build Tree' });
  const field = (label: string) =>
    dialog.locator('.control-item').filter({ hasText: label }).locator('input');
  const open = async () => {
    await page.locator('.engine-container .trigger').click();
    await page.getByText('Build Adaptive Tree').click();
    await expect(dialog).toBeVisible();
  };

  await open();
  await expect(field('Move Time')).toHaveValue('700');
  await expect(field('Max Depth')).toHaveValue('3');
  await expect(select(page, 'Branch Color').locator('.curr-val')).toHaveText('White');
  await field('Move Time').fill('900');
  await field('Move Time').blur();
  await field('Max Depth').fill('5');
  await field('Max Depth').blur();
  await choose(page, 'Branch Color', 'Black');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  await open();
  await expect(field('Move Time')).toHaveValue('700');
  await expect(field('Max Depth')).toHaveValue('5');
  await expect(select(page, 'Branch Color').locator('.curr-val')).toHaveText('White');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.keyboard.press('ArrowRight'); // Black to move
  await open();
  await expect(select(page, 'Branch Color').locator('.curr-val')).toHaveText('Black');
});

// --- Adding a card ---

test('the note type chosen for a new card is remembered, and makes it a cloze or not', async ({ page }) => {
  await page.addInitScript(() => {
    const models = [
      { name: 'Chess', isCloze: false, hasPgn: true },
      { name: 'Chess Cloze', isCloze: true, hasPgn: true },
    ];
    Object.defineProperty(window, '__ANKI_MODELS_INFO__', { get: () => models, set() {} });
    Object.defineProperty(window, '__ANKI_DECKS__', { get: () => ['Deck', 'Other'], set() {} });
  });
  await openEditor(page, '1. e4 *', { isSaved: false });
  const isCloze = () => run(page, 'return g.chapters.isCloze');
  const saved = () =>
    page.evaluate(() => {
      const last = (window as any).sent.filter((m: string) => m.startsWith('chessRs:saveExportTargets:')).at(-1);
      return last && JSON.parse(last.slice('chessRs:saveExportTargets:'.length));
    });
  expect(await isCloze()).toBe(false);
  await expect.poll(saved).toEqual({ deck: 'Deck', note: 'Chess' });
  await choose(page, 'Note', 'Chess Cloze');
  await expect.poll(isCloze).toBe(true);
  await choose(page, 'Deck', 'Other');
  await expect.poll(saved).toEqual({ deck: 'Other', note: 'Chess Cloze' });
  await choose(page, 'Note', 'Chess');
  await expect.poll(isCloze).toBe(false);
});

// --- Importing puzzles ---

test("the opponent's move comes first for note types that flip, unless you say otherwise", async ({ page }) => {
  await page.addInitScript(() => {
    const models = ['Chess', 'Flips'].map((name) => ({ name, isCloze: false, hasPgn: true }));
    Object.defineProperty(window, '__ANKI_MODELS_INFO__', { get: () => models, set() {} });
    (window as any).__CHESS_MODEL_CONFIGS__ = [
      { modelName: 'Chess', cards: [{ cardName: 'Card 1', config: { flipPgn: false } }] },
      { modelName: 'Flips', cards: [{ cardName: 'Card 1', config: { flipPgn: true } }] },
    ];
  });
  await page.route('https://lichess.org/api/puzzle/batch/**', (route) =>
    route.fulfill({
      json: { puzzles: [{ puzzle: { id: 'abcde', themes: [], solution: ['e2e4'] }, game: { pgn: '' } }] },
    }),
  );
  await openEditor(page, '1. e4 *', { isSaved: false });
  await page.getByTitle('Import Game').click();
  await page.getByText('Puzzles', { exact: true }).click();
  await page.getByRole('button', { name: /^(Get|Fetch|Find)/ }).click();
  const leadIn = page.getByLabel("Start with the opponent's move");
  const noteType = page.getByTitle('Note type for the new cards');
  await noteType.selectOption('Chess');
  await expect(leadIn).not.toBeChecked();
  await noteType.selectOption('Flips');
  await expect(leadIn).toBeChecked();
  await leadIn.uncheck();
  await expect(leadIn).not.toBeChecked();
  await noteType.selectOption('Chess');
  await noteType.selectOption('Flips');
  await expect(leadIn).toBeChecked();
});

// --- Settings ---

/** The settings of all note types, as the add-on gives them to its settings window */
async function openSettings(page: Page) {
  await page.addInitScript((defaults) => {
    const card = (cardName: string, config: object) => ({ cardName, config: { ...defaults, ...config } });
    const w = window as any;
    w.__CHESS_MODEL_CONFIGS__ = [
      { modelName: 'A', cards: [card('A1', { timer: 1000 }), card('A2', { timer: 2000 }), card('A3', { timer: 3000 })] },
      { modelName: 'B', cards: [card('B1', { timer: 4000 })] },
      { modelName: 'C', cards: [card('C1', { timer: 5000 })] },
    ];
  }, defaultConfig);
  page.on('dialog', (dialog) => dialog.accept());
  await openCard(page);
  await page.keyboard.press('Control+c');
  await expect(page.locator('.settings-window')).toBeVisible();
}

const timer = (page: Page) => page.evaluate(() => (window as any).gameStore.getUserConfig.timer);
const save = (page: Page) => page.locator('.save-btn');

test('each card type shows its own settings, and keeps what was changed', async ({ page }) => {
  await openSettings(page);
  await expect.poll(() => timer(page)).toBe(1000);
  await expect(save(page)).toBeDisabled();
  await choose(page, 'Card', 'A2');
  await expect.poll(() => timer(page)).toBe(2000);
  await expect(save(page)).toBeDisabled();
  await page.evaluate(() => ((window as any).gameStore.getUserConfig.timer = 2500));
  await expect(save(page)).toBeEnabled();
  await choose(page, 'Type', 'B');
  await expect.poll(() => timer(page)).toBe(4000);
  await choose(page, 'Type', 'A');
  await expect.poll(() => timer(page)).toBe(1000);
  await choose(page, 'Card', 'A2');
  await expect.poll(() => timer(page)).toBe(2500);
});

test('deleting a card type leaves the settings of the others alone', async ({ page }) => {
  await openSettings(page);
  await page.getByTitle('Delete Card Side').click();
  await expect(select(page, 'Card').locator('.curr-val')).toHaveText('A2');
  await expect.poll(() => timer(page)).toBe(2000);
  await expect(save(page)).toBeDisabled();
});

test('deleting a note type leaves the settings of the others alone', async ({ page }) => {
  await openSettings(page);
  await choose(page, 'Type', 'B');
  await page.getByTitle('Delete Note Type').click();
  await expect(select(page, 'Type').locator('.curr-val')).toHaveText('A');
  await expect.poll(() => timer(page)).toBe(1000);
  await choose(page, 'Type', 'C');
  await expect.poll(() => timer(page)).toBe(5000);
  await expect(save(page)).toBeDisabled();
});

for (const [name, key, sidebar] of [
  ['settings', 'Control+c', '.settings-window .sidebar'],
  ['help', 'Control+h', '.modal-sidebar'],
])
  test(`the ${name} sidebar folds away on a tall screen`, async ({ page }) => {
    await openCard(page);
    await page.keyboard.press(key);
    const bar = page.locator(sidebar);
    const arrow = bar.getByLabel('Toggle Sidebar');
    await expect(bar).toBeVisible();
    await expect(arrow).toHaveCount(0);

    await page.setViewportSize({ width: 500, height: 900 });
    await expect(bar).toHaveClass(/collapsed/);
    await arrow.dispatchEvent('click');
    await expect(bar).not.toHaveClass(/collapsed/);

    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(arrow).toHaveCount(0);
    await page.setViewportSize({ width: 500, height: 900 });
    await expect(bar).toHaveClass(/collapsed/); // folded again
  });
