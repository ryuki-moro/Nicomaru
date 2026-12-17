/**
 * 会場の図面写真から、会場の登録フォームの下書きを読み取る（#789）。
 *
 * Workers AI の画像対応モデルに図面を渡し、会場名・形・幅・奥行き・高砂の位置を JSON で返させる。
 * 読み取れない・範囲外の値は null にして、その項目はスタッフの手入力に任せる。
 */
import {
  HALL_METERS_MAX,
  HALL_METERS_MIN,
  HALL_NAME_MAX,
  HALL_SHAPES,
  type HallShape,
} from '@/lib/seating/layout';
import { z } from 'zod';

import { readWorkersAiResult, type WorkersAiBinding } from './workersAi';

/** 画像を読めて JSON Mode に対応するモデル */
export const HALL_PLAN_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';

/** 画面で縮小した図面（data URI）の上限。長辺1600pxの JPEG なら十分に収まる */
export const HALL_PLAN_IMAGE_MAX_CHARS = 4_000_000;

export const hallPlanRequestSchema = z
  .object({
    image: z
      .string()
      .max(HALL_PLAN_IMAGE_MAX_CHARS, '図面の写真が大きすぎます')
      .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/, '図面の写真を選んでください'),
  })
  .strict();

/** 読み取り結果。高砂の位置はフォームと同じく％（0〜100） */
export interface HallPlanDraft {
  name: string | null;
  hallShape: HallShape | null;
  widthM: number | null;
  depthM: number | null;
  takasagoX: number | null;
  takasagoY: number | null;
}

/** デモで Workers AI が使えないときに返す読み取り結果 */
export const DEMO_HALL_PLAN: HallPlanDraft = {
  name: 'グランドホール',
  hallShape: 'wide',
  widthM: 24,
  depthM: 16,
  takasagoX: 50,
  takasagoY: 6,
};

const PROMPT = `あなたは結婚式場の図面を読む係です。渡された画像は会場（披露宴のホール）の平面図です。
高砂（新郎新婦の席）がある壁を上にした向きで見て、次を読み取ってください。
- name: 図面に書かれた会場名（無ければ省く）
- hallShape: 高砂が長い辺にあれば "wide"、短い辺にあれば "tall"
- widthM: 左右の幅（m）。寸法が mm なら m に直す
- depthM: 高砂の壁から入口側の壁までの奥行き（m）
- takasagoX: 高砂の中心の位置。左端0〜右端100の％
- takasagoY: 高砂の中心の位置。上端0〜下端100の％
図面に寸法が書かれていない値は推測せず省いてください。`;

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    hallShape: { type: 'string', enum: HALL_SHAPES },
    widthM: { type: 'number' },
    depthM: { type: 'number' },
    takasagoX: { type: 'number' },
    takasagoY: { type: 'number' },
  },
};

const meters = z.number().min(HALL_METERS_MIN).max(HALL_METERS_MAX);
const percent = z.number().min(0).max(100);
/** 項目ごとに検証し、読めない値だけを null にする（ほかの項目は生かす） */
const draftSchema = z.object({
  name: z.string().trim().min(1).max(HALL_NAME_MAX).nullable().catch(null).default(null),
  hallShape: z.enum(HALL_SHAPES).nullable().catch(null).default(null),
  widthM: meters.nullable().catch(null).default(null),
  depthM: meters.nullable().catch(null).default(null),
  takasagoX: percent.nullable().catch(null).default(null),
  takasagoY: percent.nullable().catch(null).default(null),
});

export function toHallPlanDraft(raw: unknown): HallPlanDraft {
  const parsed = draftSchema.safeParse(raw);
  return parsed.success ? parsed.data : draftSchema.parse({});
}

export async function readHallPlan(ai: WorkersAiBinding, image: string): Promise<HallPlanDraft> {
  const result = await ai.run(HALL_PLAN_MODEL, {
    messages: [
      { role: 'system', content: PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'この会場の図面を読み取ってください。' },
          { type: 'image_url', image_url: { url: image } },
        ],
      },
    ],
    response_format: { type: 'json_schema', json_schema: OUTPUT_SCHEMA },
    temperature: 0.1,
    max_tokens: 512,
  });
  return toHallPlanDraft(readWorkersAiResult(result));
}
