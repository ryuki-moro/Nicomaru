import { describe, expect, it } from 'vitest';

import { checkGuestResponses, describeGuestFinding } from '@/lib/ai/guestCheck';
import type { GuestPerson, GuestResponse } from '@/lib/services/guests';

const person = (id: string, fullName: string, kana = 'ふりがな'): GuestPerson => ({
  id,
  fullName,
  kana,
  ageCategory: 'adult',
  gender: 'female',
  allergyNote: '',
  assistanceNeeds: [],
  assistanceNote: '',
  tagIds: [],
  relationship: 'friend',
  answeredRelationship: 'friend',
  checked: false,
  seatRole: null,
  customSeatTitle: null,
  seatTitle: '',
  suggestedSeatTitle: '',
});

const response = (
  id: string,
  people: GuestPerson[],
  address = '東京都千代田区丸の内1-1-1',
  attending = true,
): GuestResponse => ({
  id,
  attending,
  guestSide: 'bride',
  relationship: 'friend',
  respondedAt: '2026-11-01T00:00:00Z',
  postalCode: address ? '100-0005' : '',
  address,
  mergedAt: null,
  duplicateOf: null,
  people,
});

describe('checkGuestResponses', () => {
  it('1人1行の表にして、ふりがな・送付先の未回答と同じお名前の重複をルールで挙げる', () => {
    const result = checkGuestResponses([
      response('r1', [person('g1', '山田 花子'), person('g2', '山田 太郎', '')]),
      response('r2', [person('g3', '佐藤 健様')], ''),
      response('r3', [person('g4', '山田 花子')]),
    ]);
    expect(result.rows.map((r) => [r.row, r.fullName, r.companion])).toEqual([
      [1, '山田 花子', false],
      [2, '山田 太郎', true],
      [3, '佐藤 健様', false],
      [4, '山田 花子', false],
    ]);
    const described = result.findings.map((f) => describeGuestFinding(f, result.rows));
    expect(described).toEqual([
      '山田 太郎さま（同伴） ふりがな： 「ふりがな」が未入力です',
      '佐藤 健様さま 住所： 送付先のご住所が未回答です',
      '山田 花子さま 氏名： 山田 花子さまと同じ内容です',
    ]);
  });

  it('AIへ渡すのは氏名・ふりがな・住所だけで、同伴者の住所は空にする', () => {
    const result = checkGuestResponses([
      response('r1', [person('g1', '山田 花子'), person('g2', '山田 太郎')]),
    ]);
    expect(result.llmInput).toBe(
      '氏名,ふりがな,住所\n1,山田 花子,ふりがな,東京都千代田区丸の内1-1-1\n2,山田 太郎,ふりがな,',
    );
    expect(result.llmInput).not.toContain('100-0005');
  });

  it('ご欠席の回答には送付先を伺わないので、住所の未回答を挙げない', () => {
    const result = checkGuestResponses([response('r1', [person('g1', '欠席 花子')], '', false)]);
    expect(result.findings).toEqual([]);
  });

  it('回答が無ければ何も挙げない', () => {
    expect(checkGuestResponses([])).toEqual({ rows: [], findings: [], llmInput: '' });
  });
});
