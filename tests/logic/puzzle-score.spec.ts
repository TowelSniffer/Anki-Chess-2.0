import { test, expect } from '@playwright/test';
import { scorePuzzle } from '$features/chessJs/puzzleScore';
import { Playback } from '$features/chessJs/playback';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const flawless = { solved: true, mistakes: 0, mistakesOnMove: 0, outOfTime: false };
const forgiving = { handicap: 1, strictScoring: false, timer: 0 };
const strict = { ...forgiving, strictScoring: true };

test('no score while it can still go either way', () => {
  const unsolved = { ...flawless, solved: false };
  expect(scorePuzzle(unsolved, forgiving)).toBeNull();
  expect(scorePuzzle(unsolved, strict)).toBeNull();
  expect(scorePuzzle({ ...unsolved, mistakes: 1, mistakesOnMove: 1 }, forgiving)).toBeNull();
  expect(scorePuzzle({ ...unsolved, outOfTime: true }, forgiving)).toBeNull();
});

test('perfect needs something the settings would have forgiven', () => {
  expect(scorePuzzle(flawless, forgiving)).toBe('perfect');
  expect(scorePuzzle(flawless, { handicap: 0, strictScoring: false, timer: 5000 })).toBe('perfect');
  expect(scorePuzzle(flawless, { handicap: 0, strictScoring: false, timer: 0 })).toBe('pass');
  expect(scorePuzzle(flawless, strict)).toBe('pass');
});

test('forgiven mistakes and a late solution still pass', () => {
  expect(scorePuzzle({ ...flawless, mistakes: 1, mistakesOnMove: 1 }, forgiving)).toBe('pass');
  expect(scorePuzzle({ ...flawless, outOfTime: true }, { ...forgiving, timer: 5000 })).toBe('pass');
  // The handicap is for each move, not for the whole puzzle
  expect(scorePuzzle({ ...flawless, mistakes: 4 }, forgiving)).toBe('pass');
});

test('fails as soon as it is certain', () => {
  const unsolved = { ...flawless, solved: false };
  expect(scorePuzzle({ ...unsolved, mistakes: 2, mistakesOnMove: 2 }, forgiving)).toBe('fail');
  expect(scorePuzzle({ ...unsolved, mistakes: 1, mistakesOnMove: 1 }, { ...forgiving, handicap: 0 })).toBe('fail');
  expect(scorePuzzle({ ...unsolved, mistakes: 1 }, strict)).toBe('fail');
  expect(scorePuzzle({ ...unsolved, outOfTime: true }, { ...strict, timer: 5000 })).toBe('fail');
});

test('a playback is playing until its last step, and stops for good', async () => {
  const log: string[] = [];
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const playback = new Playback(() => log.push('end'));
  playback.next(5, () => {
    log.push(`one ${playback.isPlaying}`);
    playback.next(5, () => log.push('two'));
  });
  expect(playback.isPlaying).toBe(true);
  await expect.poll(() => playback.isPlaying).toBe(false);
  expect(log).toEqual(['one false', 'two', 'end']);

  playback.next(5, () => log.push('never'));
  playback.stop();
  expect(playback.isPlaying).toBe(false);
  await wait(30);
  expect(log).toHaveLength(3);
});
