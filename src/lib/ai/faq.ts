/**
 * FAQ一次回答（9-7）の検索と「答えない」判定。純関数。
 *
 * 質問を2文字ずつに区切り（ひらがなだけの組は助詞・語尾なので捨てる）、
 * 資料（タイトル+本文）にその組がどれだけ含まれるかで根拠の有無を決める。
 * 基準を満たす資料が無ければ回答せず、「担当者に確認します」を返す（7-5 低確信時の無回答）。
 * 回答文は資料の本文をそのまま返す。言い換えや補足は生成しないので、資料に無いことは言わない。
 */
import type { z } from 'zod';

import type { faqAnswerOutputSchema } from './schemas';

export type FaqAnswerOutput = z.infer<typeof faqAnswerOutputSchema>;

export interface KnowledgeChunk {
  id: string;
  title: string;
  body: string;
}

/** 質問の2文字組のうち資料に含まれる割合の下限。これ未満は根拠なしとして答えない。 */
export const FAQ_MIN_COVERAGE = 0.6;
/** 一致した2文字組の最低数。「駐車場」だけの一致のような偶然を根拠にしない。 */
export const FAQ_MIN_MATCHES = 3;
export const FAQ_NO_ANSWER_MESSAGE = '資料に記載が見つかりませんでした。担当者に確認します。';
export const FAQ_QUESTION_MAX = 200;

const HIRAGANA_ONLY = /^[ぁ-ゟ]+$/;

/**
 * 言い換えの対応。質問の言い方が資料と違っても、対応する語が資料にあれば根拠として数える。
 * 2文字組の重なりだけでは「車で行けますか」→駐車場のような言い換えがほぼ落ちるため（#864）。
 * 車椅子は駐車場の話ではないので除く。
 */
const RELATED_TERMS: { question: RegExp; document: string }[] = [
  { question: /車(?!椅子)/, document: '駐車場' },
  { question: /持ち込/, document: '持ち込み' },
  { question: /日程|変更したい|延期/, document: '日程変更' },
  { question: /持ち物|持って行|持参/, document: '持ち物' },
  { question: /控室|待合/, document: '控室' },
];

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
  const related = RELATED_TERMS.some(
    (term) =>
      term.question.test(question) &&
      !question.includes(term.document) &&
      text.includes(term.document),
  );
  if (related) {
    matches = Math.max(matches, FAQ_MIN_MATCHES);
    return { matches, coverage: Math.max(matches / wanted.size, FAQ_MIN_COVERAGE) };
  }
  return { matches, coverage: matches / wanted.size };
}

/** 根拠のある資料があればその本文を答えに、無ければ answer=null で返す。 */
export function answerFromKnowledge(question: string, chunks: KnowledgeChunk[]): FaqAnswerOutput {
  const ranked = chunks
    .map((chunk) => ({ chunk, ...scoreChunk(question, chunk) }))
    .filter((r) => r.coverage >= FAQ_MIN_COVERAGE && r.matches >= FAQ_MIN_MATCHES)
    .sort((a, b) => b.coverage - a.coverage || b.matches - a.matches);
  const best = ranked[0];
  if (!best) return { answer: null, sources: [], confidence: 0 };
  return {
    answer: best.chunk.body,
    sources: ranked.slice(0, 3).map((r) => ({ title: r.chunk.title, knowledgeId: r.chunk.id })),
    confidence: Math.round(best.coverage * 100) / 100,
  };
}
