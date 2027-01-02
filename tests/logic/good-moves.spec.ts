// Which moves are good enough for the tree builder. Scores are from the side to move.
import { test, expect } from '@playwright/test';
import { GoodMoves, type MoveScore } from '../../src/features/engine/goodMoves';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

const cp = (value: number): MoveScore => ({ value, isMate: false });
const mate = (value: number): MoveScore => ({ value, isMate: true });

const cases: { name: string; scores: MoveScore[]; kept: number[] }[] = [
  { name: 'within the margin of the best', scores: [cp(40), cp(15), cp(9)], kept: [0, 1] },
  { name: 'a later move turns out better', scores: [cp(10), cp(60), cp(35)], kept: [1, 2] },
  { name: 'a mate turns up after all', scores: [cp(300), mate(4), cp(290)], kept: [1] },
  { name: 'mates as quick as the best', scores: [mate(3), mate(3), mate(4)], kept: [0, 1] },
  { name: 'a quicker mate', scores: [mate(3), mate(2), mate(3)], kept: [1] },
  { name: 'being mated: the longest', scores: [mate(-5), mate(-5), mate(-2)], kept: [0, 1] },
  { name: 'being mated is never good enough', scores: [cp(-500), mate(-9)], kept: [0] },
];
for (const { name, scores, kept } of cases)
  test(name, () => {
    const good = new GoodMoves(30);
    for (const [i, score] of scores.entries()) if (!good.add(String(i), score)) break;
    expect(good.found.map(({ uci }) => Number(uci))).toEqual(kept);
  });

test('when the engine can stop', () => {
  const good = new GoodMoves(30);
  expect(good.isClear(cp(40), 17)).toBe(false); // the first decides the rest: take the time
  expect(good.isClear(cp(40), 18)).toBe(true);
  good.add('a', cp(40));
  expect(good.isClear(cp(-200), 14)).toBe(true); // hopeless
  expect(good.isClear(cp(-200), 13)).toBe(false);
  expect(good.isClear(cp(0), 17)).toBe(false); // close
  good.add('b', mate(3));
  expect(good.isClear(mate(3), 5)).toBe(true); // as quick: no need to look on
  expect(good.isClear(mate(4), 5)).toBe(false);
});
