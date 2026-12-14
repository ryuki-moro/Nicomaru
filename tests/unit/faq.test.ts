import { describe, expect, it } from 'vitest';

import { cosineSimilarity } from '@/lib/ai/embedding';
import { answerFromKnowledge, FAQ_MIN_SIMILARITY, scoreChunk } from '@/lib/ai/faq';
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
  it('全角・半角の違いは吸収する', () => {
    expect(scoreChunk('ＤＲＥＳＳ', { id: 'x', title: 'dress', body: 'dress' }).matches).toBe(4);
  });

  describe('埋め込み検索', () => {
    const parking = { ...chunks[0], embedding: [1, 0, 0] };
    const dress = { ...chunks[1], embedding: [0, 1, 0] };
    it('言い換えは近いベクトルで拾い、遠い・ベクトルの無い資料では答えない', () => {
      // 「パーキング」は2文字組が重ならないので、埋め込みだけが根拠になる
      const near = answerFromKnowledge('パーキングは使えますか', [parking, dress], [0.9, 0.1, 0]);
      expect(near.answer).toBe(chunks[0].body);
      expect(near.sources).toEqual([{ title: '駐車場のご案内', knowledgeId: 'a' }]);
      expect(near.confidence).toBeGreaterThanOrEqual(FAQ_MIN_SIMILARITY);
      const far = answerFromKnowledge('パーキングは使えますか', [parking, dress], [0.6, 0.6, 0.5]);
      expect(far.answer).toBeNull();
      expect(answerFromKnowledge('パーキングは使えますか', chunks, [1, 0, 0]).answer).toBeNull();
      expect(answerFromKnowledge('パーキングは使えますか', [parking], null).answer).toBeNull();
    });
    it('2文字組が根拠にならない質問は、ベクトルが近くなければ従来どおり答えない', () => {
      const r = answerFromKnowledge('駐車場は予約できますか', [parking], [0, 0, 1]);
      expect(r.answer).toBeNull();
    });
    it('cosineSimilarity は長さ違い・零ベクトルを0にする', () => {
      expect(cosineSimilarity([1, 2], [1])).toBe(0);
      expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
      expect(cosineSimilarity([1, 0], [2, 0])).toBeCloseTo(1);
    });
  });
});
