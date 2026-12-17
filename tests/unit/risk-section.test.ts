import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { RiskSection } from '@/app/(staff)/cases/[caseId]/RiskSection';

const risk = {
  scoreValue: 40,
  scoreLevel: 'high' as const,
  reasons: [{ conditionKey: 'overdue', name: '期限超過の宿題がある', description: null }],
  calculatedAt: '2026-12-01T00:00:00.000Z',
};
const render = (postWedding: boolean) =>
  renderToStaticMarkup(createElement(RiskSection, { caseId: 'case-1', risk, postWedding }));

describe('案件詳細の遅れの度合い（#752）', () => {
  it('挙式日を過ぎた案件は「式後」とだけ出し、点数・理由・再計算を出さない', () => {
    const html = render(true);
    expect(html).toContain('式後');
    expect(html).not.toContain('40点');
    expect(html).not.toContain('期限超過の宿題がある');
    expect(html).not.toContain('再計算');
  });

  it('挙式前の案件は点数・理由・再計算を出す', () => {
    const html = render(false);
    expect(html).not.toContain('式後');
    // 見出し「遅れの度合い」と別の呼び方（遅れそう度）を並べない（#825）
    expect(html).toContain('40点');
    expect(html).not.toContain('遅れそう度');
    expect(html).toContain('期限超過の宿題がある');
    expect(html).toContain('再計算する');
  });
});
