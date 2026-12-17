import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LogoutButton } from '@/components/layout/LogoutButton';
import { STAGE_MAP_MIN_WIDTH_PX, STAGE_PIN_MIN_GAP_PX, freePinSpot } from '@/lib/stage';

describe('ログアウトの当たり', () => {
  it('見た目を変えず、透明な疑似要素で高さ44px(h-11)を確保する', () => {
    const html = renderToStaticMarkup(createElement(LogoutButton));
    expect(html).toContain('min-h-[36px]');
    expect(html).toContain('after:h-11');
    expect(html).toContain('after:top-1/2');
  });
});

describe('freePinSpot', () => {
  // 幅340px（390pxの画面の会場図）に置いたときの、中心どうしの距離（px）
  const px = (a: number[], b: { x: number; y: number }, aspect: number) =>
    Math.hypot(
      (a[0] - b.x) * STAGE_MAP_MIN_WIDTH_PX,
      ((a[1] - b.y) * STAGE_MAP_MIN_WIDTH_PX) / aspect,
    );

  it('空いていれば希望の位置', () => {
    expect(freePinSpot([], [0.5, 0.5])).toEqual([0.5, 0.5]);
  });

  it.each([0.75, 1.5, 2])(
    '縦横比 %s でも、続けて追加した目印が25pxの大きさで重ならず、図の外に出ない',
    (aspect) => {
      const pins: { x: number; y: number }[] = [];
      for (let i = 0; i < 30; i += 1) {
        const [x, y] = freePinSpot(pins, [0.5, 0.5], aspect);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
        for (const p of pins)
          expect(px([x, y], p, aspect)).toBeGreaterThanOrEqual(STAGE_PIN_MIN_GAP_PX);
        pins.push({ x, y });
      }
      expect(STAGE_PIN_MIN_GAP_PX).toBeGreaterThan(25);
    },
  );

  it('隅でもはみ出さない', () => {
    const [x, y] = freePinSpot([{ x: 0.97, y: 0.97 }], [1, 1]);
    expect(x).toBeLessThanOrEqual(1);
    expect(y).toBeLessThanOrEqual(1);
    expect(px([x, y], { x: 0.97, y: 0.97 }, 1.5)).toBeGreaterThanOrEqual(STAGE_PIN_MIN_GAP_PX);
  });
});
