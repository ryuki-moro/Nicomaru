/**
 * 埋め込み検索（FAQ一次回答 9-7）。Cloudflare Workers AI の埋め込みモデルで文を数値ベクトルにし、
 * コサイン類似度で資料との近さを測る。「パーキング」と「駐車場」のような言い換えを拾うために使う。
 */
import type { WorkersAiBinding } from './workersAi';

/** 日本語を含む多言語に対応する埋め込みモデル（1024次元）。変えたら資料の埋め込みは自動で作り直される。 */
export const EMBEDDING_MODEL = '@cf/baai/bge-m3';

/** 1回の呼び出しで埋め込む文の数の上限（質問1件＋資料の作り直し分）。 */
export const EMBEDDING_BATCH = 50;

/** 文ごとのベクトルを、入力と同じ順で返す。応答の形が想定と違えば例外にする。 */
export async function embedTexts(ai: WorkersAiBinding, texts: string[]): Promise<number[][]> {
  const result = (await ai.run(EMBEDDING_MODEL, { text: texts })) as { data?: unknown };
  const data = result?.data;
  if (
    !Array.isArray(data) ||
    data.length !== texts.length ||
    !data.every((v) => Array.isArray(v) && v.length > 0 && v.every((n) => Number.isFinite(n)))
  )
    throw new Error('Workers AI の埋め込み応答が想定の形ではありませんでした');
  return data as number[][];
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
