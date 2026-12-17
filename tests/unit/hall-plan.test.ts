import { describe, expect, it } from 'vitest';

import {
  HALL_PLAN_MODEL,
  hallPlanRequestSchema,
  readHallPlan,
  toHallPlanDraft,
} from '@/lib/ai/hallPlan';

const IMAGE = 'data:image/jpeg;base64,/9j/4AAQ';

describe('会場の図面写真の読み取り（#789）', () => {
  it('図面を画像としてモデルに渡し、読み取った値を返す', async () => {
    let sent: { model: string; input: Record<string, unknown> } | undefined;
    const ai = {
      run: async (model: string, input: Record<string, unknown>) => {
        sent = { model, input };
        return {
          response: {
            name: 'ローズホール',
            hallShape: 'tall',
            widthM: 14.5,
            depthM: 22,
            takasagoX: 50,
            takasagoY: 5,
          },
        };
      },
    };
    expect(await readHallPlan(ai, IMAGE)).toEqual({
      name: 'ローズホール',
      hallShape: 'tall',
      widthM: 14.5,
      depthM: 22,
      takasagoX: 50,
      takasagoY: 5,
    });
    expect(sent?.model).toBe(HALL_PLAN_MODEL);
    const messages = sent?.input.messages as { content: unknown }[];
    expect(messages[1].content).toContainEqual({ type: 'image_url', image_url: { url: IMAGE } });
  });

  it('読み取れない・範囲外の値は null にし、ほかの項目は残す', () => {
    expect(
      toHallPlanDraft({ name: '', hallShape: 'round', widthM: 0, depthM: 18, takasagoX: 140 }),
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
