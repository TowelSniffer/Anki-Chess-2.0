import type { Page } from '@playwright/test';

/**
 * Notes every animation the board starts and every sound played from here on, for takeTrace:
 * 'e2-e4' is a piece sliding, 'xd5' one fading away, '♪move' a sound (with muteAudio off).
 */
export const traceBoard = (page: Page) =>
  page.evaluate(() => {
    const w = window as any;
    w.boardTrace = [];
    const { animation } = w.gameStore.cg.state;
    const square = ([x, y]: number[]) => 'abcdefgh'[x] + (y + 1);
    const at = (key: string) => ['abcdefgh'.indexOf(key[0]), +key[1] - 1];
    let current = animation.current;
    Object.defineProperty(animation, 'current', {
      configurable: true,
      get: () => current,
      set(value) {
        current = value;
        if (!value) return;
        const slides = [...value.plan.anims].map(([to, [dx, dy]]: [string, number[]]) => {
          const [x, y] = at(to);
          return `${square([x + dx, y + dy])}-${to}`;
        });
        const fades = [...value.plan.fadings.keys()].map((key) => `x${key}`);
        w.boardTrace.push([...slides, ...fades].sort().join(' '));
      },
    });
    HTMLMediaElement.prototype.play = async function () {
      w.boardTrace.push(`♪${this.src.match(/([a-z]+)\.\w+$/i)?.[1]}`);
    };
  });

/** What was noted since the last time, once the board has come to rest */
export async function takeTrace(page: Page): Promise<string[]> {
  await page.waitForTimeout(350);
  return page.evaluate(() => (window as any).boardTrace.splice(0));
}
