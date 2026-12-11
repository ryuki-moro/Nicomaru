import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import TimelinePage from '@/app/(couple)/mypage/timeline/page';
import { LIST_PAGE_SIZE } from '@/lib/constants';

vi.mock('@/lib/auth/session', () => ({ requirePageUser: async () => ({ role: 'couple' }) }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/cases', () => ({
  listCases: async () => ({ items: [{ id: 'own-case' }] }),
  caseRow: async () => ({
    wedding_date: '2028-06-10',
    case_tasks: [
      ...Array.from({ length: LIST_PAGE_SIZE + 2 }, (_, index) => ({
        id: `task-${index}`,
        title: `準備項目${index}`,
        due_date: index < LIST_PAGE_SIZE ? '2028-02-01' : '2028-02-29',
        status: 'not_started',
        phase_name: '準備中',
      })),
      {
        id: 'task-fix',
        title: '不備のある項目',
        due_date: '2028-03-10',
        status: 'needs_fix',
        phase_name: '準備中',
      },
      {
        id: 'task-waived',
        title: '対応不要の項目',
        due_date: '2028-03-10',
        status: 'waived',
        phase_name: '準備中',
      },
    ],
  }),
}));

async function renderCalendar(date: string) {
  return renderToStaticMarkup(
    await TimelinePage({ searchParams: Promise.resolve({ view: 'calendar', date }) }),
  );
}

it('選択日には一覧の最初の50件より後のやることもすべて表示し、各詳細を開ける', async () => {
  const html = await renderCalendar('2028-02-29');
  for (const index of [LIST_PAGE_SIZE, LIST_PAGE_SIZE + 1]) {
    expect(html).toContain(`href="/mypage/tasks/task-${index}?from=calendar&amp;date=2028-02-29"`);
  }
  expect(html).not.toContain('href="/mypage/tasks/task-0?');
  expect(html).toContain('やること 2件');
  expect(html).not.toContain('宿題');
});

it('対応不要は月表示から外し、不備ありは件数を読み上げ名と点の色で示す', async () => {
  const html = await renderCalendar('2028-03-10');
  expect(html).toContain('不備のある項目');
  expect(html).not.toContain('対応不要の項目');
  expect(html).toContain('やること 1件');
  expect(html).toContain('やること1件、うち不備あり1件');
  expect(html).toContain('bg-danger');
});

it('一覧は各カードに状態を出し、カード全体を詳細へのリンクにして、見出しに済んだ件数を添える（#345）', async () => {
  const html = renderToStaticMarkup(
    await TimelinePage({ searchParams: Promise.resolve({ page: '2' }) }),
  );
  expect(html).toContain('4件中1件済');
  expect(html).toContain('未着手');
  expect(html).toContain('不備あり');
  expect(html).toContain('対応不要');
  expect(html).not.toContain('関連するやること');
  // 詳細へのリンクの中に、題名と状態が入っている
  expect(html).toMatch(
    /<a [^>]*href="\/mypage\/tasks\/task-fix[^>]*>[^]*?不備のある項目[^]*?不備あり/,
  );
});
