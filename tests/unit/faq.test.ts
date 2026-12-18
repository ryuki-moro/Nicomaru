import { describe, expect, it } from 'vitest';

import { answerFromKnowledge, scoreChunk } from '@/lib/ai/faq';
import { faqAnswerOutputSchema } from '@/lib/ai/schemas';

const chunks = [
  {
    id: 'a',
    title: '駐車場のご案内',
    body: '駐車場は80台分あり、挙式当日は無料でご利用いただけます。',
  },
  { id: 'b', title: 'ドレスの持ち込み', body: 'ドレスの持ち込み料は1着30,000円です。' },
];

describe('FAQ一次回答の検索', () => {
  it('根拠のある質問は資料の本文と出典で答える', () => {
    const r = answerFromKnowledge('駐車場は無料ですか', chunks);
    expect(r.answer).toBe(chunks[0].body);
    expect(r.sources).toEqual([{ title: '駐車場のご案内', knowledgeId: 'a' }]);
    expect(faqAnswerOutputSchema.safeParse({ ...r, sources: [] }).success).toBe(true);
  });
  it('根拠が無い質問・資料が空・検索語が取れない質問は答えない', () => {
    for (const q of [
      '二次会の会場はありますか',
      '駐車場は予約できますか',
      '車椅子で入れますか',
      'ありますか',
      '',
    ]) {
      expect(answerFromKnowledge(q, chunks).answer).toBeNull();
    }
    expect(answerFromKnowledge('駐車場は無料ですか', []).answer).toBeNull();
  });
  it('言い換えの質問でも該当する資料を参照して答える（#864）', () => {
    expect(answerFromKnowledge('車で行けますか', chunks).sources[0]?.title).toBe('駐車場のご案内');
    expect(answerFromKnowledge('ドレスは持ち込めますか？', chunks).sources[0]?.title).toBe(
      'ドレスの持ち込み',
    );
    expect(
      answerFromKnowledge('日程を変更したい', [
        { id: 'c', title: 'キャンセル・日程変更', body: '挙式日の変更は3か月前まで無料です。' },
      ]).sources[0]?.title,
    ).toBe('キャンセル・日程変更');
    // 車椅子は駐車場の話ではないので答えない
    expect(answerFromKnowledge('車椅子で入れますか', chunks).answer).toBeNull();
  });
  it('全角・半角の違いは吸収する', () => {
    expect(scoreChunk('ＤＲＥＳＳ', { id: 'x', title: 'dress', body: 'dress' }).matches).toBe(4);
  });
});
