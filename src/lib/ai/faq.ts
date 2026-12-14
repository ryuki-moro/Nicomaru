/**
 * FAQ一次回答（9-7）の検索と「答えない」判定。純関数。
 *
 * 質問を2文字ずつに区切り（ひらがなだけの組は助詞・語尾なので捨てる）、
 * 資料（タイトル+本文）にその組がどれだけ含まれるかで根拠の有無を決める。
 * 基準を満たす資料が無ければ回答せず、「担当者に確認します」を返す（7-5 低確信時の無回答）。
 * 回答文は資料の本文をそのまま返す。言い換えや補足は生成しないので、資料に無いことは言わない。
 */
import type { z } from 'zod';

import { cosineSimilarity } from './embedding';
import type { faqAnswerOutputSchema } from './schemas';

export type FaqAnswerOutput = z.infer<typeof faqAnswerOutputSchema>;

export interface KnowledgeChunk {
  id: string;
  title: string;
  body: string;
  /** 資料の埋め込み。まだ作っていない資料は無く、その資料は2文字組の判定だけで探す。 */
  embedding?: number[] | null;
}

/** 質問の2文字組のうち資料に含まれる割合の下限。これ未満は根拠なしとして答えない。 */
export const FAQ_MIN_COVERAGE = 0.6;
/** 一致した2文字組の最低数。「駐車場」だけの一致のような偶然を根拠にしない。 */
export const FAQ_MIN_MATCHES = 3;
/**
 * 質問と資料の埋め込みのコサイン類似度の下限。言い換え（パーキング／駐車場）を拾うための救済で、
 * 誤答より無回答に倒すため高めに置く。実モデルでの校正は未実施（docs/FAQ一次回答AI.md）。
 */
export const FAQ_MIN_SIMILARITY = 0.8;
export const FAQ_NO_ANSWER_MESSAGE = '資料に記載が見つかりませんでした。担当者に確認します。';
export const FAQ_QUESTION_MAX = 200;

const HIRAGANA_ONLY = /^[ぁ-ゟ]+$/;

function bigrams(text: string): Set<string> {
  const chars = [
    ...text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]+/gu, ''),
  ];
  const grams = new Set<string>();
  for (let i = 0; i + 1 < chars.length; i++) {
    const gram = chars[i] + chars[i + 1];
    if (!HIRAGANA_ONLY.test(gram)) grams.add(gram);
  }
  return grams;
}

export function scoreChunk(question: string, chunk: KnowledgeChunk) {
  const wanted = bigrams(question);
  if (!wanted.size) return { matches: 0, coverage: 0 };
  const text = `${chunk.title}${chunk.body}`.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  let matches = 0;
  for (const gram of wanted) if (text.includes(gram)) matches++;
  return { matches, coverage: matches / wanted.size };
}

/**
 * 根拠のある資料があればその本文を答えに、無ければ answer=null で返す。
 * 2文字組の重なりか、埋め込みの近さ（questionEmbedding がある場合）のどちらかが基準を満たせば根拠とする。
 */
export function answerFromKnowledge(
  question: string,
  chunks: KnowledgeChunk[],
  questionEmbedding?: number[] | null,
): FaqAnswerOutput {
  const ranked = chunks
    .map((chunk) => {
      const { matches, coverage } = scoreChunk(question, chunk);
      const keyword = coverage >= FAQ_MIN_COVERAGE && matches >= FAQ_MIN_MATCHES ? coverage : 0;
      const similarity =
        questionEmbedding && chunk.embedding
          ? cosineSimilarity(questionEmbedding, chunk.embedding)
          : 0;
      return { chunk, score: Math.max(keyword, similarity >= FAQ_MIN_SIMILARITY ? similarity : 0) };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best) return { answer: null, sources: [], confidence: 0 };
  return {
    answer: best.chunk.body,
    sources: ranked.slice(0, 3).map((r) => ({ title: r.chunk.title, knowledgeId: r.chunk.id })),
    confidence: Math.round(best.score * 100) / 100,
  };
}
