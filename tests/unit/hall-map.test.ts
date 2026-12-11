/**
 * #449 演出の会場図（HallMap / StagePlanEditor）で端のピン切れと重なりを解消する。
 *   - 座標 0 / 1 付近のピン・卓が clamp() で内枠に収まり、overflow-hidden で切れない
 *   - 入場ルートの中間点と演出ピンが見た目で区別でき、選択中のピンが最前面（z-index）に出る
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { HallMap, tablePositionStyle, type HallMapTone } from '@/components/seating/HallMap';
import { StagePlanEditor } from '@/components/stage/StagePlanEditor';
import type { HallShape, HallSize, TableShape } from '@/lib/seating/layout';
import type { StagePlan } from '@/lib/stage';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

/** CSS の clamp / calc 式（px・% のみ）を指定コンテナサイズ basePx で数値評価する */
function evalCssLength(expr: string, basePx: number): number {
  let s = expr;
  while (/(?:clamp|calc)\([^()]+\)/.test(s)) {
    s = s.replace(/(clamp|calc)\(([^()]+)\)/g, (_, fn: string, inner: string) => {
      if (fn === 'calc') return `${evalLinear(inner, basePx)}px`;
      const [min, val, max] = inner.split(',').map((part) => evalLinear(part, basePx));
      return `${Math.max(min, Math.min(val, max))}px`;
    });
  }
  return evalLinear(s, basePx);
}

function evalLinear(expr: string, basePx: number): number {
  let total = 0;
  let sign = 1;
  for (const token of expr.trim().split(/\s+/)) {
    if (token === '+') {
      sign = 1;
    } else if (token === '-') {
      sign = -1;
    } else if (token.endsWith('%')) {
      total += sign * (parseFloat(token) / 100) * basePx;
    } else {
      total += sign * parseFloat(token);
    }
  }
  return total;
}

const BUTTON_RE = /<button\b[^>]*>[\s\S]*?<\/button>/g;
const findButton = (html: string, labelPart: string): string => {
  const buttons = html.match(BUTTON_RE) ?? [];
  const found = buttons.find((b) => b.includes(labelPart));
  if (!found) throw new Error(`ボタンが見つかりません: ${labelPart}`);
  return found;
};

describe('tablePositionStyle: 端のピン・卓を内枠に収める', () => {
  const cases: {
    label: string;
    hall: HallShape;
    aspect: number;
    widthPx: number;
    shape: TableShape;
    scale?: number;
  }[] = [
    {
      label: '横型・演出ピン（PC幅）',
      hall: 'wide',
      aspect: 18 / 12,
      widthPx: 600,
      shape: 'round',
      scale: 0.45,
    },
    {
      label: '横型・演出ピン（スマホ幅）',
      hall: 'wide',
      aspect: 18 / 12,
      widthPx: 320,
      shape: 'round',
      scale: 0.45,
    },
    {
      label: '横型・演出ピン（最大幅）',
      hall: 'wide',
      aspect: 18 / 12,
      widthPx: 760,
      shape: 'round',
      scale: 0.45,
    },
    {
      label: '横型・ルート中間点',
      hall: 'wide',
      aspect: 18 / 12,
      widthPx: 600,
      shape: 'round',
      scale: 0.32,
    },
    { label: '横型・円卓', hall: 'wide', aspect: 3 / 2, widthPx: 600, shape: 'round', scale: 1 },
    {
      label: '横型・横長テーブル',
      hall: 'wide',
      aspect: 3 / 2,
      widthPx: 600,
      shape: 'rect',
      scale: 1,
    },
    {
      label: '横型・縦長テーブル',
      hall: 'wide',
      aspect: 3 / 2,
      widthPx: 600,
      shape: 'rectv',
      scale: 1,
    },
    {
      label: '縦型・演出ピン',
      hall: 'tall',
      aspect: 3 / 4,
      widthPx: 440,
      shape: 'round',
      scale: 0.45,
    },
    { label: '縦型・円卓', hall: 'tall', aspect: 3 / 4, widthPx: 440, shape: 'round', scale: 1 },
  ];

  const coords: [number, number][] = [
    [0, 0],
    [0.84, 0.05],
    [0.5, 0.98],
    [1, 1],
    [0.5, 0.5],
  ];

  const RATIO: Record<TableShape, number> = { round: 1, rect: 2.4, rectv: 1 / 2.6 };

  for (const c of cases) {
    it(`${c.label}は座標 0〜1 のどこに置いても枠内に収まる`, () => {
      const heightPx = c.widthPx / c.aspect;
      for (const [x, y] of coords) {
        const style = tablePositionStyle(c.hall, c.aspect, {
          shape: c.shape,
          scale: c.scale,
          x,
          y,
        });
        const elemW = evalCssLength(style.width, c.widthPx);
        const elemH = elemW / RATIO[c.shape];
        const cx = evalCssLength(style.left, c.widthPx);
        const cy = evalCssLength(style.top, heightPx);

        expect(cx - elemW / 2).toBeGreaterThanOrEqual(0);
        expect(cx + elemW / 2).toBeLessThanOrEqual(c.widthPx);
        expect(cy - elemH / 2).toBeGreaterThanOrEqual(0);
        expect(cy + elemH / 2).toBeLessThanOrEqual(heightPx);
      }
    });
  }

  it('中央付近の座標はそのままの位置に置かれ、端だけ内枠にクランプされる', () => {
    const widthPx = 600;
    const heightPx = 400;
    const center = tablePositionStyle('wide', 1.5, { shape: 'round', scale: 0.45, x: 0.5, y: 0.5 });
    expect(evalCssLength(center.left, widthPx)).toBeCloseTo(300, 1);
    expect(evalCssLength(center.top, heightPx)).toBeCloseTo(200, 1);

    const topEdge = tablePositionStyle('wide', 1.5, { shape: 'round', scale: 0.45, x: 0.84, y: 0 });
    const elemW = evalCssLength(topEdge.width, widthPx);
    expect(evalCssLength(topEdge.top, heightPx)).toBeCloseTo(elemW / 2 + 4, 1);
  });

  it('compact 表示でも端の卓が枠内に収まる', () => {
    const widthPx = 220;
    const heightPx = widthPx / (3 / 2);
    const style = tablePositionStyle('wide', 3 / 2, { shape: 'round', scale: 1, x: 0, y: 1 }, true);
    const elemW = evalCssLength(style.width, widthPx);
    const cx = evalCssLength(style.left, widthPx);
    const cy = evalCssLength(style.top, heightPx);
    expect(cx - elemW / 2).toBeGreaterThanOrEqual(0);
    expect(cy + elemW / 2).toBeLessThanOrEqual(heightPx);
  });
});

describe('HallMap: 重なり順（z-index）と補助印の見た目', () => {
  it('選択中 > accent > 通常 の順に重なり、それぞれ見た目で区別できる', () => {
    const tones: Record<string, HallMapTone | undefined> = {
      a: undefined,
      b: 'accent',
      c: undefined,
      d: 'warn',
    };
    const html = renderToStaticMarkup(
      createElement(HallMap, {
        hall: 'wide',
        tables: [
          { key: 'a', name: 'ピンA', capacity: 0, shape: 'round', scale: 0.45, x: 0.5, y: 0.5 },
          { key: 'b', name: 'ルート点2', capacity: 0, shape: 'round', scale: 0.32, x: 0.5, y: 0.5 },
          { key: 'c', name: 'ピンC', capacity: 0, shape: 'round', scale: 0.45, x: 0.5, y: 0.5 },
          { key: 'd', name: 'ピンD', capacity: 0, shape: 'round', scale: 0.45, x: 0.5, y: 0.5 },
        ],
        selectedKey: 'a',
        editable: false,
        onSelect: () => {},
        tone: (t) => tones[t.key],
      }),
    );

    const selected = findButton(html, 'ピンA');
    const accent = findButton(html, 'ルート点2');
    const normal = findButton(html, 'ピンC');
    const warn = findButton(html, 'ピンD');

    expect(selected).toContain('z-30');
    expect(selected).toContain('bg-primary');
    expect(accent).toContain('z-20');
    expect(accent).toContain('bg-hero-bg');
    expect(accent).toContain('border-primary');
    expect(accent).toContain('ring-2');
    expect(normal).toContain('z-10');
    expect(normal).toContain('bg-surface');
    expect(warn).toContain('z-10');
    expect(warn).toContain('bg-danger-bg');
  });
});

describe('StagePlanEditor: 端のピン切れ解消とルート中間点・選択ピンの区別', () => {
  const hallSize: HallSize = {
    hallShape: 'wide',
    widthM: 18,
    depthM: 12,
    takasagoX: 0.5,
    takasagoY: 0.12,
  };

  const plan: StagePlan = {
    status: 'draft',
    version: 1,
    feedback: null,
    submittedAt: null,
    pins: [
      {
        id: 'route-1',
        kind: 'route',
        label: '新郎新婦の入場',
        note: null,
        x: 0.5,
        y: 0.98,
        heightM: null,
        path: [
          [0.5, 0.98],
          [0.5, 0.57],
          [0.5, 0.27],
        ],
      },
      {
        id: 'spot-1',
        kind: 'spotlight',
        label: '入場のスポット',
        note: null,
        x: 0.5,
        y: 0.62,
        heightM: 4,
        path: null,
      },
      {
        id: 'screen-1',
        kind: 'screen',
        label: 'プロフィール映像',
        note: null,
        x: 0.84,
        y: 0.05,
        heightM: 2.4,
        path: null,
      },
    ],
  };

  it('入場ルート選択時は始点が最前面、中間点「2」が演出ピン「照」と見た目で区別でき、端のピンは clamp で収まる', () => {
    const html = renderToStaticMarkup(
      createElement(StagePlanEditor, {
        caseId: 'case-1',
        plan,
        hallSize,
        tour: null,
        initialPinId: 'route-1',
      }),
    );

    const routeStart = findButton(html, '入場ルート「新郎新婦の入場」');
    const routeMid = findButton(html, '新郎新婦の入場の2番目の点');
    const spotlight = findButton(html, 'スポット照明「入場のスポット」');
    const screen = findButton(html, 'スクリーン・映像「プロフィール映像」');

    expect(routeStart).toContain('z-30');
    expect(routeStart).toContain('top:clamp(');
    expect(screen).toContain('top:clamp(');
    expect(routeMid).toContain('z-20');
    expect(routeMid).toContain('bg-hero-bg');
    expect(routeMid).toContain('border-primary');
    expect(spotlight).toContain('z-10');
    expect(spotlight).toContain('bg-surface');
  });

  it('重なり位置にある演出ピンを選ぶと、そのピンが最前面（z-30）に表示される', () => {
    const html = renderToStaticMarkup(
      createElement(StagePlanEditor, {
        caseId: 'case-1',
        plan,
        hallSize,
        tour: null,
        initialPinId: 'spot-1',
      }),
    );

    const spotlight = findButton(html, 'スポット照明「入場のスポット」');
    const routeStart = findButton(html, '入場ルート「新郎新婦の入場」');
    expect(spotlight).toContain('z-30');
    expect(routeStart).toContain('z-10');
    expect(html).not.toContain('新郎新婦の入場の2番目の点');
  });
});
