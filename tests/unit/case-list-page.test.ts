import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { listCases } = vi.hoisted(() => ({ listCases: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({
  requirePageUser: async () => ({ id: 'planner', role: 'planner' }),
  getAppUser: async () => ({ id: 'planner', role: 'planner' }),
}));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/cases', () => ({ listCases, patchCase: async () => {} }));
vi.mock('@/lib/d1/messages', () => ({ unreadCounts: async () => ({}) }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: () => {},
  usePathname: () => '/cases',
  useSearchParams: () => new URLSearchParams(),
}));

import CaseListPage from '@/app/(staff)/cases/page';
import { caseProgressLabel } from '@/lib/case-display';

const base = {
  weddingDate: '2027-05-01',
  status: 'active',
  planTypeName: 'スタンダード',
  partners: [],
};

describe('案件一覧（K01）', () => {
  it('やることの進捗は件数と割合、0件は「未割当」と示す', () => {
    expect(caseProgressLabel(0, 0)).toBe('未割当');
    expect(caseProgressLabel(1, 3)).toBe('1 / 3 件（33%）');
  });

  it('スマホ用のカードで、進捗・遅れの度合い・未割当・未算出を文字で読め、詳細を開ける', async () => {
    listCases.mockResolvedValue({
      items: [
        {
          ...base,
          id: 'case-a',
          caseCode: 'C-0001',
          coupleName: '架空 太郎・架空 花子',
          total: 4,
          done: 2,
          risk: { score_value: 80, score_level: 'high', reasons: [] },
        },
        {
          ...base,
          id: 'case-b',
          caseCode: 'C-0002',
          coupleName: '試験 一郎・試験 二子',
          total: 0,
          done: 0,
          risk: null,
        },
      ],
      hasNext: true,
      truncated: false,
    });
    const html = renderToStaticMarkup(
      await CaseListPage({ searchParams: Promise.resolve({ page: '2' }) }),
    );

    // スマホではカード、PCでは表。画面幅で片方だけを出す
    const cards = html.slice(
      html.indexOf('<ul class="space-y-2 sm:hidden"'),
      html.indexOf('</ul>'),
    );
    // 一覧のいまのページを詳細へ引き継ぎ、詳細の「案件一覧」で同じページへ戻す（#394）
    expect(cards).toContain('href="/cases/case-a?page=2"');
    expect(cards).toContain('href="/cases/case-b?page=2"');
    expect(cards).toContain('2 / 4 件（50%）');
    expect(cards).toContain('未割当');
    // カードでは未算出を「—」だけにせず文字で出す
    expect(cards).toMatch(/<span class="text-text-muted">未算出<\/span>/);
    expect(cards).toContain('遅れの度合い');
    expect(html).toContain('class="table-wrap hidden sm:block"');

    // ページ送りは両方の幅で共通
    expect(html).toContain('href="/cases"');
    expect(html).toContain('href="/cases?page=3"');
  });

  it('検索語と並び順で絞り込んだ一覧から開く詳細に、その条件を載せる（#394）', async () => {
    listCases.mockResolvedValue({
      items: [
        {
          ...base,
          id: 'case-a',
          caseCode: 'C-0001',
          coupleName: '架空 太郎・架空 花子',
          total: 0,
          done: 0,
          risk: null,
        },
      ],
      hasNext: false,
      truncated: false,
    });
    const html = renderToStaticMarkup(
      await CaseListPage({ searchParams: Promise.resolve({ q: ' 架空 ', sort: 'risk' }) }),
    );
    const detail = 'href="/cases/case-a?q=%E6%9E%B6%E7%A9%BA&amp;sort=risk"';
    // スマホのカードと PC の表の両方
    expect(html.split(detail)).toHaveLength(3);
  });
});
