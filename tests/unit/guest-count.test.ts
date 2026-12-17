import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/components/chat/UnreadBadge', () => ({ UnreadBadge: () => null }));

import { CaseBasicInfo } from '@/app/(staff)/cases/[caseId]/CaseOverview';
import { compareGuestCount } from '@/lib/guest-count';
import type { GuestSummary } from '@/lib/services/guests';

const summary = (attendingPeople: number, byAge = { adult: 0, child: 0, infant: 0 }) =>
  ({
    responses: 1,
    attendingPeople,
    declinedPeople: 0,
    byAge,
    allergyPeople: 0,
    assistancePeople: 0,
    pendingPeople: 0,
  }) satisfies GuestSummary;

describe('案件の人数と出欠のご出席人数', () => {
  it('回答がまだ無ければ何も出さない', () => {
    expect(compareGuestCount(50, { ...summary(0), responses: 0 })).toBeNull();
  });

  it('一致していれば内訳だけを出し、食い違いは出さない', () => {
    expect(compareGuestCount(5, summary(5, { adult: 3, child: 1, infant: 1 }))).toEqual({
      attending: 'ご出席 5名（大人3・子ども1・幼児1）',
      mismatch: null,
    });
  });

  it('出席が多い・少ないときに食い違いを知らせる', () => {
    expect(compareGuestCount(4, summary(6))?.mismatch).toBe('出席が2名多い');
    expect(compareGuestCount(10, summary(7))?.mismatch).toBe('出席が3名少ない');
  });

  it('人数が未設定なら食い違いとはしない', () => {
    expect(compareGuestCount(null, summary(3))?.mismatch).toBeNull();
  });

  it('案件詳細の基本情報に、人数と並べて食い違いが出る', () => {
    const result = compareGuestCount(10, summary(7, { adult: 5, child: 1, infant: 1 }));
    const html = renderToStaticMarkup(
      createElement(CaseBasicInfo, {
        items: [
          {
            label: '人数',
            value: '10名',
            note: result?.attending,
            warn: result?.mismatch ?? undefined,
          },
        ],
      }),
    );
    expect(html).toContain('10名');
    expect(html).toContain('ご出席 7名（大人5・子ども1・幼児1）');
    expect(html).toContain('出席が3名少ない');
  });
});
