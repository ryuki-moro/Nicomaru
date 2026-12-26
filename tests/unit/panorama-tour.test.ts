// 360度ビューのミニ会場図の折りたたみ設定と照明ラベル（#451）。
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  COMPACT_MAP_WIDTH,
  PanoramaTour,
  mapPluginConfig,
  touchMoveOptions,
} from '@/components/venue/PanoramaTour';
import type { PanoramaTourData } from '@/lib/d1/panoramas';

const baseTour = (
  variants: Array<'normal' | 'reception' | 'dark'>,
  withSplat = false,
): PanoramaTourData => ({
  hall: {
    id: 'h1',
    name: 'テスト会場',
    hallShape: 'tall',
    widthM: 10,
    depthM: 16,
    takasagoX: 0.5,
    takasagoY: 0.05,
    splat: withSplat ? { url: '/api/halls/h1/splat', sizeBytes: 1_000_000, alignment: null } : null,
  },
  panoramas: [
    {
      id: 'p1',
      x: 0.5,
      y: 0.3,
      heightM: 1.5,
      yawOffset: 0,
      capturedAt: null,
      active: true,
      photos: variants.map((variant) => ({
        variant,
        sizeBytes: 1024,
        imageUrl: `/img/p1?variant=${variant}`,
      })),
      imageUrl: `/img/p1?variant=${variants[0]}`,
    },
  ],
  links: [],
});

describe('mapPluginConfig（#451 ミニ会場図の折りたたみ）', () => {
  const map = { w: 73, h: 116 };

  it('スマホ幅（390px 画面のビューア幅 304px 等）では初期折りたたみ・開閉ボタン有効にする', () => {
    for (const width of [304, 390, COMPACT_MAP_WIDTH - 1]) {
      const config = mapPluginConfig(map, width);
      expect(config.visibleOnLoad).toBe(false);
      expect(config.buttons).toEqual({
        maximize: true,
        close: true,
        reset: false,
        north: false,
      });
      expect(config.center).toEqual({ x: 36.5, y: 58 });
    }
  });

  it('PC幅では初期表示のままにし、開閉ボタンも使える', () => {
    for (const width of [COMPACT_MAP_WIDTH, 1064]) {
      const config = mapPluginConfig(map, width);
      expect(config.visibleOnLoad).toBe(true);
      expect(config.buttons.close).toBe(true);
      expect(config.buttons.maximize).toBe(true);
    }
  });

  it('幅が未計測（0）のときは不用意に折りたたまない', () => {
    expect(mapPluginConfig(map, 0).visibleOnLoad).toBe(true);
  });
});

describe('PanoramaTour の照明ラベルと操作群（#451）', () => {
  it('照明が複数あるとき、視覚的な「照明」ラベルを aria-labelledby でグループに結び付ける', () => {
    const html = renderToStaticMarkup(
      createElement(PanoramaTour, { tour: baseTour(['normal', 'reception']) }),
    );
    const groupMatch = html.match(/<div role="group" aria-labelledby="([^"]+)"[^>]*>/);
    expect(groupMatch).not.toBeNull();
    const labelId = groupMatch![1];
    expect(html).toContain(
      `<span id="${labelId}" class="text-label font-medium text-text-secondary">照明</span>`,
    );
    expect(html).toContain('>通常</button>');
    expect(html).toContain('>披露宴</button>');
  });

  it('照明が1種類だけのときは照明切り替えグループを出さない', () => {
    const html = renderToStaticMarkup(createElement(PanoramaTour, { tour: baseTour(['normal']) }));
    expect(html).not.toContain('role="group"');
    expect(html).not.toContain('>照明<');
  });

  it('3Dデータがあっても、試験表示の入口はふだん出さず（?experimental=1 のときだけ）、照明の操作は崩れない', () => {
    const html = renderToStaticMarkup(
      createElement(PanoramaTour, {
        tour: baseTour(['normal', 'reception'], true),
        vr: { takasago: true, tables: [] },
      }),
    );
    expect(html).not.toContain('3Dで歩く（試験）');
    expect(html).toContain('>照明</span>');
    expect(html).toContain('>通常</button>');
    expect(html).toContain('>披露宴</button>');
  });
});

describe('スマホの1本指の扱い（#535）', () => {
  it('通常は2本指でだけ写真を回し、全画面では1本指で回す', () => {
    expect(touchMoveOptions(false)).toEqual({ touchmoveTwoFingers: true });
    expect(touchMoveOptions(true)).toEqual({ touchmoveTwoFingers: false });
  });

  it('スマホ向けに回し方の説明を出す', () => {
    const markup = renderToStaticMarkup(
      createElement(PanoramaTour, { tour: baseTour(['normal']) }),
    );
    expect(markup).toContain('2本指で写真を回せます。1本指でなぞると画面が動きます。');
  });
});
