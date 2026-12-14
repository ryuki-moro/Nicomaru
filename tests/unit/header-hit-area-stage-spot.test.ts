import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LogoutButton } from '@/components/layout/LogoutButton';
import { STAGE_PIN_MIN_GAP, freePinSpot } from '@/lib/stage';

describe('ログアウトの当たり', () => {
  it('見た目を変えず、透明な疑似要素で高さ44px(h-11)を確保する', () => {
    const html = renderToStaticMarkup(createElement(LogoutButton));
    expect(html).toContain('min-h-[36px]');
    expect(html).toContain('after:h-11');
    expect(html).toContain('after:top-1/2');
  });
});

describe('freePinSpot', () => {
  const dist = (a: number[], b: { x: number; y: number }) => Math.hypot(a[0] - b.x, a[1] - b.y);

  it('空いていれば希望の位置', () => {
    expect(freePinSpot([], [0.5, 0.5])).toEqual([0.5, 0.5]);
  });

  it('続けて追加しても全て離れて置かれ、図の外に出ない', () => {
    const pins: { x: number; y: number }[] = [];
    for (let i = 0; i < 30; i += 1) {
      const [x, y] = freePinSpot(pins, [0.5, 0.5]);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
      for (const p of pins) expect(dist([x, y], p)).toBeGreaterThanOrEqual(STAGE_PIN_MIN_GAP);
      pins.push({ x, y });
    }
  });

  it('隅でもはみ出さない', () => {
    const [x, y] = freePinSpot([{ x: 0.97, y: 0.97 }], [1, 1]);
    expect(x).toBeLessThanOrEqual(1);
    expect(y).toBeLessThanOrEqual(1);
    expect(dist([x, y], { x: 0.97, y: 0.97 })).toBeGreaterThanOrEqual(STAGE_PIN_MIN_GAP);
  });
});
