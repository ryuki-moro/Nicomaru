import { describe, expect, it } from 'vitest';

import { generateAnswer, selectEvidence, SYSTEM_PROMPT } from '@/lib/ai/conversationAnswer';
import type { WorkersAiBinding } from '@/lib/ai/workersAi';

const evidence = [{ id: 'k1', title: '駐車場のご案内', body: '駐車場は80台分あります。' }];

const fakeAi = (output: unknown) => {
  const calls: { messages: { role: string; content: string }[] }[] = [];
  const ai = {
    run: async (_model: string, input: { messages: { role: string; content: string }[] }) => {
      calls.push(input);
      return { response: JSON.stringify(output) };
    },
  } as unknown as WorkersAiBinding;
  return { ai, calls };
};

const ask = (output: unknown, chunks = evidence, context = '[app:guests] 出席3人') => {
  const { ai, calls } = fakeAi(output);
  return { result: generateAnswer(ai, '質問', [], chunks, context), calls };
};

describe('generateAnswer', () => {
  it('app の出どころに題名と画面のリンクを付ける', async () => {
    const { result } = ask({
      answer: '出席は3人です。',
      sources: [{ kind: 'app', section: 'guests' }],
    });
    expect(await result).toEqual({
      answer: '出席は3人です。',
      sources: [{ kind: 'app', section: 'guests', title: 'ゲストの出欠', href: '/mypage/guests' }],
    });
  });

  it('資料の出どころは evidence にある id だけ残す', async () => {
    const { result } = ask({
      answer: '80台です。',
      sources: [
        { kind: 'knowledge', id: 'k1' },
        { kind: 'knowledge', id: 'other' },
      ],
    });
    expect((await result)?.sources).toEqual([
      { kind: 'knowledge', knowledgeId: 'k1', title: '駐車場のご案内' },
    ]);
  });

  it('一般の知識の出どころに固定の題名を付ける', async () => {
    const { result } = ask({ answer: '目安です。', sources: [{ kind: 'general' }] });
    expect((await result)?.sources).toEqual([{ kind: 'general', title: '一般的な目安' }]);
  });

  it('一覧に無い節だけ・answer が null のときは null', async () => {
    expect(
      await ask({ answer: '答え', sources: [{ kind: 'app', section: 'meeting' }] }).result,
    ).toBeNull();
    expect(await ask({ answer: null, sources: [] }).result).toBeNull();
  });

  it('案件データと資料の本文を渡し、資料が0件でも呼ぶ', async () => {
    const withDocs = ask({ answer: 'a', sources: [{ kind: 'general' }] });
    await withDocs.result;
    const prompt = withDocs.calls[0].messages[1].content;
    expect(prompt).toContain('[app:guests] 出席3人');
    expect(prompt).toContain('駐車場は80台分あります。');

    const noDocs = ask({ answer: 'a', sources: [{ kind: 'general' }] }, []);
    expect(await noDocs.result).not.toBeNull();
    expect(noDocs.calls).toHaveLength(1);
  });

  it('記録・資料だけを出どころに「情報が無い」と答える回答は null、通常の回答は返す', async () => {
    const missing = {
      answer: '記録を見るかぎり、ケーキの持ち込みに関する情報はありません。',
      sources: [{ kind: 'app', section: 'case' }],
    };
    expect(await ask(missing).result).toBeNull();
    const normal = {
      answer: 'ゲストの出欠の記録では、16人です。',
      sources: [{ kind: 'app', section: 'guests' }],
    };
    expect((await ask(normal).result)?.answer).toBe(normal.answer);
  });

  it('「見つかりません」を含むだけの回答は null にしない', async () => {
    const output = {
      answer: 'やることの記録では、未完了のやることは見つかりません。',
      sources: [{ kind: 'app', section: 'tasks' }],
    };
    expect(await ask(output).result).not.toBeNull();
  });

  it('SYSTEM_PROMPT に文ごとの名指し・答えが無いときの null・例が入っている', () => {
    for (const word of [
      '文頭で出どころを名指し',
      'answer を null、sources を空',
      '例(アプリ)',
      '例(資料)',
      '例(読み取り)',
      '例(一般)',
      '例(答えが無い)',
    ])
      expect(SYSTEM_PROMPT).toContain(word);
  });

  it('SYSTEM_PROMPT に言い方の型と式場ごとに違う事柄が入っている', () => {
    for (const word of [
      'の記録では',
      'とあります',
      '可能性が高い',
      'おそらく',
      '料金',
      '持ち込み',
      '時間',
      '会場の設備',
      'キャンセル',
    ])
      expect(SYSTEM_PROMPT).toContain(word);
  });

  it('SYSTEM_PROMPT に、この案件のゲストの名前・人数は案件データの範囲で答えてよいと入っている', () => {
    expect(SYSTEM_PROMPT).toContain(
      'この案件のゲストの名前・人数は、案件のデータに含まれる範囲で答えてよい',
    );
  });
});

describe('selectEvidence', () => {
  const parking = {
    id: 'p',
    title: '駐車場のご案内',
    body: '駐車場は80台分あり、挙式当日は無料でご利用いただけます。',
  };
  const other = { id: 'o', title: '控室', body: '控室は新婦様用に2部屋ご用意しています。' };

  it('言い換えの質問でも重なる資料を返す', () => {
    expect(selectEvidence('駐車場は何台とめられる？', undefined, [other, parking])).toEqual([
      parking,
    ]);
  });

  it('重なりが全く無い質問は空', () => {
    expect(selectEvidence('花火は？', undefined, [parking, other])).toEqual([]);
  });

  it('厳しい判定に当たる資料があればそれだけを返す', () => {
    const loose = { id: 'l', title: '送迎', body: '駐車' };
    expect(selectEvidence('駐車場はある？', undefined, [loose, parking])).toEqual([parking]);
  });
});
