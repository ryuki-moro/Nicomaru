import { describe, expect, it } from 'vitest';

import { formatCoupleNames, sortPartnersByRole } from '@/lib/format';

describe('formatCoupleNames / sortPartnersByRole（#560）', () => {
  it('bride が先の入力でも PARTNER_ROLES 順（新郎・新婦）かつ「・」区切りにそろえる', () => {
    const input = [
      { partnerRole: 'bride', fullName: '山田 花子' },
      { partnerRole: 'groom', fullName: '山田 太郎' },
    ];
    expect(formatCoupleNames(input)).toBe('山田 太郎・山田 花子');
    // 元の配列を破壊しない
    expect(input[0]?.partnerRole).toBe('bride');
  });

  it('groom が先の入力でも同じ結果を返す', () => {
    expect(
      formatCoupleNames([
        { partnerRole: 'groom', fullName: '石井 健太' },
        { partnerRole: 'bride', fullName: '石井 結衣' },
      ]),
    ).toBe('石井 健太・石井 結衣');
  });

  it('空文字・空白のみ・null・undefined を除外し、余計な区切り文字を付けない', () => {
    expect(
      formatCoupleNames([
        { partnerRole: 'groom', fullName: '   ' },
        { partnerRole: 'bride', fullName: '山田 花子' },
      ]),
    ).toBe('山田 花子');
    expect(
      formatCoupleNames([
        { partnerRole: 'groom', fullName: null },
        { partnerRole: 'bride', fullName: undefined },
      ]),
    ).toBe('');
  });

  it('未知の役割は既定の役割の後ろに並べる', () => {
    const sorted = sortPartnersByRole([
      { partnerRole: 'partner_a', fullName: 'その他' },
      { partnerRole: 'bride', fullName: '新婦' },
      { partnerRole: 'groom', fullName: '新郎' },
    ]);
    expect(sorted.map((p) => p.partnerRole)).toEqual(['groom', 'bride', 'partner_a']);
  });
});
