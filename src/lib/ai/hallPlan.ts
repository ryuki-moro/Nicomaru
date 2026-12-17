/**
 * 会場の図面写真から、会場の登録フォームの下書きを読み取る（#789）。
 *
 * Workers AI の画像対応モデルに図面を渡し、会場名・寸法・高砂の位置を JSON で書き写させ、
 * フォームの幅・奥行き・形・高砂の位置に直す。
 * 読み取れない・範囲外の値は null にして、その項目はスタッフの手入力に任せる。
 */
import {
  HALL_METERS_MAX,
  HALL_METERS_MIN,
  HALL_NAME_MAX,
  HALL_SHAPES,
  TAKASAGO_Y_DEFAULT,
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

/**
 * モデルには図に書かれたものを書き写させるだけにし、幅・奥行き・形・高砂の向きの変換はコードで行う。
 * 「高砂を上にした向きで奥行きを答える」のように考えさせると、奥行きと形を毎回省いた（2026-12 の試験）。
 */
const PROMPT = `あなたは結婚式場の図面を書き写す係です。渡された画像は会場（披露宴のホール）の平面図です。
画像の向きのまま、次を書き写してください。
- name: 図面に書かれた会場名。無ければ ""
- horizontalDimension: 部屋の左右（横向き）の寸法線に書かれた数字と単位を、書かれたまま（例 "18,000"、"24m"）。無ければ ""
- verticalDimension: 部屋の上下（縦向き）の寸法線に書かれた数字と単位を、書かれたまま。寸法線は部屋の左右の脇にあることが多い。無ければ ""
- takasagoSide: 高砂（新郎新婦の席）が接している壁。上なら "top"、下なら "bottom"、左なら "left"、右なら "right"
- takasagoX: 高砂の中心の位置。部屋の左端0〜右端100の％
- takasagoY: 高砂の中心の位置。部屋の上端0〜下端100の％`;

const SIDES = ['top', 'bottom', 'left', 'right'] as const;
/** 高砂の中心が高砂の壁から離れうる上限（奥行きに対する割合） */
const TAKASAGO_Y_MAX = 0.3;
type Side = (typeof SIDES)[number];

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    horizontalDimension: { type: 'string' },
    verticalDimension: { type: 'string' },
    takasagoSide: { type: 'string', enum: SIDES },
    takasagoX: { type: 'number' },
    takasagoY: { type: 'number' },
  },
  required: [
    'name',
    'horizontalDimension',
    'verticalDimension',
    'takasagoSide',
    'takasagoX',
    'takasagoY',
  ],
};

/** 書かれた寸法（"18,000"・"24m"・"12.6 m"）を m にする。m の上限を超える数は mm とみなす */
function toMeters(text: unknown): number | null {
  if (typeof text !== 'string') return null;
  const match = /\d[\d,]*(?:\.\d+)?/.exec(text);
  if (!match) return null;
  const n = Number(match[0].replaceAll(',', ''));
  return /mm/i.test(text) || n > HALL_METERS_MAX ? n / 1000 : n;
}

/**
 * 画像の向きでの高砂の位置（0〜1）を、高砂の壁を上にした会場図の位置に回す。
 * 例: 左の壁にある高砂は、図を右に90度回して上に持ってくる。
 */
function rotate(side: Side, x: number, y: number): [number, number] {
  if (side === 'bottom') return [1 - x, 1 - y];
  if (side === 'left') return [1 - y, x];
  if (side === 'right') return [y, 1 - x];
  return [x, y];
}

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

/** モデルの書き写しから、フォームに入れる下書きを作る */
export function toHallPlanDraft(raw: unknown): HallPlanDraft {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const side: Side = SIDES.includes(r.takasagoSide as Side) ? (r.takasagoSide as Side) : 'top';
  const horizontal = toMeters(r.horizontalDimension);
  const vertical = toMeters(r.verticalDimension);
  // 高砂の壁に沿う寸法が幅、高砂から入口へ向かう寸法が奥行き
  const [widthM, depthM] =
    side === 'left' || side === 'right' ? [vertical, horizontal] : [horizontal, vertical];
  const [x, y] =
    typeof r.takasagoX === 'number' && typeof r.takasagoY === 'number'
      ? rotate(side, r.takasagoX / 100, r.takasagoY / 100)
      : [null, null];
  return draftSchema.parse({
    name: r.name,
    hallShape: widthM !== null && depthM !== null ? (widthM >= depthM ? 'wide' : 'tall') : null,
    widthM,
    depthM,
    takasagoX: x === null ? null : Math.round(x * 100),
    // 高砂は壁際にある。壁から離れた値は読み違い（試験で反対の壁の値を返した）なので既定の位置にする
    takasagoY: y === null ? null : Math.round((y <= TAKASAGO_Y_MAX ? y : TAKASAGO_Y_DEFAULT) * 100),
  });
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
