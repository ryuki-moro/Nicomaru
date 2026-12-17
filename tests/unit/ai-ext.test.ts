/**
 * AI拡張（Issue #118）の純関数テスト。
 * 日付計算はルールが正（7-5）なので、LLM の出力検証と合わせてここで固定する。
 */
import { describe, expect, it } from 'vitest';

import { aggregateHandover, buildHandoverFallback, redactForHandover } from '@/lib/ai/handover';
import { buildReschedulePlan } from '@/lib/ai/reschedule';
import { buildTemplateDraft } from '@/lib/ai/template-draft';
import { translateWithDictionary } from '@/lib/ai/translation-fallback';

describe('translation fallback', () => {
  it('定型文を日→英に訳し、未訳は原文+注意で返す', () => {
    const r = translateWithDictionary('内容を確認いたしました。独自の文です。', 'en');
    expect(r.matched).toBe(1);
    expect(r.output.text).toContain('We have reviewed');
    expect(r.output.cautions.join('')).toContain('原文のまま');
  });
  it('英→日も同じ辞書で戻せる', () => {
    const r = translateWithDictionary('Thank you for your submission.', 'ja');
    expect(r.output.text).toBe('ご提出いただきありがとうございます。');
  });
});

describe('template draft rule', () => {
  it('既存と同名・専用機能と重複する項目は出さず、残期間を超える項目は出さない', () => {
    const r = buildTemplateDraft({
      existing: [{ name: '持ち込みアイテムの一覧', due_offset_days: 30 }],
      daysUntilWedding: 40,
    });
    const names = r.templates.map((t) => t.name);
    expect(names).not.toContain('持ち込みアイテムの一覧');
    expect(names).not.toContain('招待客リストの作成');
    expect(names).not.toContain('席次の作成');
    expect(r.templates.every((t) => t.due_offset_days <= 40)).toBe(true);
  });
});

describe('handover aggregate', () => {
  it('期限超過と差し戻しを cautions に入れる', () => {
    const agg = aggregateHandover(
      [
        { title: 'A', status: 'confirmed', due_date: '2027-01-01' },
        { title: 'B', status: 'needs_fix', due_date: '2026-12-01' },
        { title: 'C', status: 'not_started', due_date: '2027-02-01' },
      ],
      '2027-01-15',
    );
    const out = buildHandoverFallback({
      caseCode: 'X-001',
      weddingDate: '2027-03-01',
      today: '2027-01-15',
      aggregate: agg,
    });
    expect(out.cautions.join('')).toContain('B');
    expect(agg.confirmed).toBe(1);
  });
});

describe('reschedule rule', () => {
  it('遅延宿題だけを後ろ倒しし、挙式日を超えない', () => {
    const plan = buildReschedulePlan({
      weddingDate: '2027-06-20',
      today: '2027-06-01',
      tasks: [
        {
          id: '1',
          title: '遅延',
          status: 'not_started',
          due_date: '2027-05-21',
          due_offset_days: 30,
        },
        {
          id: '2',
          title: '完了',
          status: 'confirmed',
          due_date: '2027-05-01',
          due_offset_days: 50,
        },
        {
          id: '3',
          title: '未来',
          status: 'not_started',
          due_date: '2027-06-10',
          due_offset_days: 10,
        },
      ],
    });
    expect(plan.shifts.map((s) => s.id)).toEqual(['1']);
    expect(plan.shifts[0].to < '2027-06-20').toBe(true);
    expect(plan.output.explanation).toContain('遅延');
  });
  it('shiftDays 指定では未提出を一律にずらす', () => {
    const plan = buildReschedulePlan({
      weddingDate: '2027-06-20',
      today: '2027-01-01',
      shiftDays: 14,
      tasks: [
        { id: '1', title: 'A', status: 'needs_fix', due_date: '2027-05-21', due_offset_days: 30 },
      ],
    });
    expect(plan.shifts[0].to).toBe('2027-06-04');
  });
  it('どの入力でも挙式日以降・過去日の案を出さない', () => {
    const today = '2027-06-01';
    const weddingDate = '2027-06-20';
    for (const shiftDays of [0, 1, 14, 90]) {
      const plan = buildReschedulePlan({
        weddingDate,
        today,
        shiftDays,
        tasks: [
          {
            id: '1',
            title: 'A',
            status: 'not_started',
            due_date: '2027-03-01',
            due_offset_days: 111,
          },
          { id: '2', title: 'B', status: 'needs_fix', due_date: '2027-06-19', due_offset_days: 1 },
        ],
      });
      for (const s of plan.shifts) {
        expect(s.to < weddingDate).toBe(true);
        expect(s.to >= today).toBe(true);
      }
    }
  });
  it('挙式日を過ぎている案件では過去日の案を出さず注意だけ出す', () => {
    const plan = buildReschedulePlan({
      weddingDate: '2027-06-20',
      today: '2027-06-25',
      tasks: [
        { id: '1', title: 'A', status: 'not_started', due_date: '2027-06-10', due_offset_days: 10 },
      ],
    });
    expect(plan.shifts).toEqual([]);
    expect(plan.output.cautions.join('')).toContain('A');
    expect(plan.output.explanation).not.toContain('遅れているやることはありません');
  });
});

describe('handover 個人情報の伏せ字', () => {
  it('氏名・メール・電話・URL を伏せ、200字に切る', () => {
    const known = [
      { value: '山田 太郎', label: '新郎' },
      { value: 'yamada@example.test', label: '[メール]' },
    ];
    const out = redactForHandover(
      '山田さん(太郎) yamada@example.test 03-1234-5678 https://example.test/a ' + 'あ'.repeat(300),
      known,
    );
    expect(out).not.toMatch(/山田|太郎|example|1234/);
    expect(out).toContain('新郎');
    expect(out).toContain('[電話]');
    expect(out).toContain('[URL]');
    expect(out.length).toBeLessThanOrEqual(200);
  });

  it('期限の日付は残し、括弧付きの電話番号は伏せる', () => {
    const out = redactForHandover(
      '提出期限は2026-12-15です。携帯 090(1234)5678 / 03 (1234) 5678',
      [],
    );
    expect(out).toContain('2026-12-15');
    expect(out).not.toMatch(/1234|5678/);
    expect(out.match(/\[電話\]/g)).toHaveLength(2);
  });
});
