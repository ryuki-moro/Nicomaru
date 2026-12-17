import { describe, expect, it } from 'vitest';

import {
  HALL_PLAN_MODEL,
  hallPlanRequestSchema,
  readHallPlan,
  toHallPlanDraft,
} from '@/lib/ai/hallPlan';

const IMAGE = 'data:image/jpeg;base64,/9j/4AAQ';

describe('会場の図面写真の読み取り（#789）', () => {
  it('図面を画像としてモデルに渡し、書き写した寸法をフォームの値に直す', async () => {
    let sent: { model: string; input: Record<string, unknown> } | undefined;
    const ai = {
      run: async (model: string, input: Record<string, unknown>) => {
        sent = { model, input };
        return {
          response: {
            name: 'ローズホール',
            horizontalDimension: '18,000',
            verticalDimension: '12,600',
            takasagoSide: 'top',
            takasagoX: 50,
            takasagoY: 6.25,
          },
        };
      },
    };
    expect(await readHallPlan(ai, IMAGE)).toEqual({
      name: 'ローズホール',
      hallShape: 'wide',
      widthM: 18,
      depthM: 12.6,
      takasagoX: 50,
      takasagoY: 6,
    });
    expect(sent?.model).toBe(HALL_PLAN_MODEL);
    const messages = sent?.input.messages as { content: unknown }[];
    expect(messages[1].content).toContainEqual({ type: 'image_url', image_url: { url: IMAGE } });
  });

  it('寸法は m と mm のどちらの書き方でも m にする', () => {
    const read = (horizontal: string, vertical: string) =>
      toHallPlanDraft({
        horizontalDimension: horizontal,
        verticalDimension: vertical,
        takasagoSide: 'top',
      });
    expect(read('24m', '16 m')).toMatchObject({ widthM: 24, depthM: 16, hallShape: 'wide' });
    expect(read('10,000mm', '16,000mm')).toMatchObject({
      widthM: 10,
      depthM: 16,
      hallShape: 'tall',
    });
    expect(read('9,500', '12.5m')).toMatchObject({ widthM: 9.5, depthM: 12.5 });
  });

  it('高砂が左・右・下の壁にある図は、高砂の壁を上にした向きに直す', () => {
    const read = (takasagoSide: string, takasagoX: number, takasagoY: number) =>
      toHallPlanDraft({
        horizontalDimension: '14,000',
        verticalDimension: '20,000',
        takasagoSide,
        takasagoX,
        takasagoY,
      });
    // 左の壁: 縦の寸法が幅、横の寸法が奥行き
    expect(read('left', 5, 50)).toMatchObject({
      widthM: 20,
      depthM: 14,
      hallShape: 'wide',
      takasagoX: 50,
      takasagoY: 5,
    });
    expect(read('right', 95, 30)).toMatchObject({ widthM: 20, takasagoX: 30, takasagoY: 5 });
    expect(read('bottom', 40, 92)).toMatchObject({ widthM: 14, takasagoX: 60, takasagoY: 8 });
  });

  it('高砂の位置が高砂の壁から離れていたら、上下の位置は既定にする', () => {
    expect(toHallPlanDraft({ takasagoSide: 'top', takasagoX: 50, takasagoY: 90 })).toMatchObject({
      takasagoX: 50,
      takasagoY: 4,
    });
  });

  it('読み取れない値は null にし、ほかの項目は残す', () => {
    expect(
      toHallPlanDraft({
        name: '',
        horizontalDimension: '',
        verticalDimension: '18m',
        takasagoSide: 'top',
      }),
    ).toEqual({
      name: null,
      hallShape: null,
      widthM: null,
      depthM: 18,
      takasagoX: null,
      takasagoY: null,
    });
    expect(toHallPlanDraft('図面ではありません')).toEqual({
      name: null,
      hallShape: null,
      widthM: null,
      depthM: null,
      takasagoX: null,
      takasagoY: null,
    });
  });

  it('JPEG・PNG・WebP の data URI だけを受け付ける', () => {
    expect(hallPlanRequestSchema.safeParse({ image: IMAGE }).success).toBe(true);
    expect(
      hallPlanRequestSchema.safeParse({ image: 'data:image/svg+xml;base64,PHN2Zz4=' }).success,
    ).toBe(false);
    expect(hallPlanRequestSchema.safeParse({ image: 'https://example.com/a.jpg' }).success).toBe(
      false,
    );
  });
});
