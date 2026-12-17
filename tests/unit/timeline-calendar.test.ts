import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import { dayMark } from '@/app/(couple)/mypage/timeline/TimelineCalendar';
import TimelinePage from '@/app/(couple)/mypage/timeline/page';
import { LIST_PAGE_SIZE } from '@/lib/constants';
import { holidayName } from '@/lib/holidays';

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
        id: 'task-submitted',
        title: '確認待ちの項目',
        due_date: '2028-04-01',
        status: 'submitted',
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

it('対応不要は月表示から外し、修正のお願いは件数を読み上げ名と「要修正」の札で示す', async () => {
  const html = await renderCalendar('2028-03-10');
  expect(html).toContain('不備のある項目');
  expect(html).not.toContain('対応不要の項目');
  expect(html).toContain('やること 1件');
  expect(html).toContain('未提出1件（うち修正のお願い1件）');
  expect(html).toMatch(/bg-danger text-white[^"]*">要修正</);
});

it('未提出の日は件数の札を、すべて提出済みの日は「済」の札を出す', async () => {
  const html = await renderCalendar('2028-02-29');
  expect(html).toMatch(/ring-primary[^"]*">2件</);
  expect(html).toContain('未提出2件');
  expect(dayMark(['submitted', 'confirmed'])).toEqual({
    kind: 'done',
    text: '済',
    label: 'やること2件はすべて提出済み',
  });
  expect(dayMark(['not_started', 'submitted'])?.text).toBe('1件');
  expect(dayMark([])).toBeNull();
});

it('一覧は各カードに状態を出し、カード全体を詳細へのリンクにして、見出しに済んだ件数を添える（#345）', async () => {
  const html = renderToStaticMarkup(
    await TimelinePage({ searchParams: Promise.resolve({ page: '2' }) }),
  );
  // 見出しは保存済みの値でなく期限から決まるので、期限の並びで3つに分かれる（#818）
  expect(html).toContain('3件中0件済');
  expect(html).toContain('1件中1件済');
  expect(html).toContain('1件中0件済・1件は確認待ち');
  expect(html).toContain('未着手');
  expect(html).toContain('修正のお願い');
  expect(html).toContain('対応不要');
  expect(html).not.toContain('関連するやること');
  // 詳細へのリンクの中に、題名と状態が入っている
  expect(html).toMatch(
    /<a [^>]*href="\/mypage\/tasks\/task-fix[^>]*>[^]*?不備のある項目[^]*?修正のお願い/,
  );
});

it('月を送ると、その月の最初の期限日を選ぶ。期限が無い月は1日を選ぶ（#447）', async () => {
  const html = await renderCalendar('2028-02-29');
  const link = (label: string) => html.match(new RegExp(`<a [^>]*aria-label="${label}"[^>]*>`))![0];
  expect(link('次の月')).toContain('date=2028-03-10');
  expect(link('前の月')).toContain('date=2028-01-01');
});

it('期限が無い月では「この月が期限のやることはありません」を出す（#447）', async () => {
  const html = await renderCalendar('2028-01-01');
  expect(html).toContain('この月が期限のやることはありません。');
  const same = await renderCalendar('2028-02-15');
  expect(same).toContain('この日が期限のやることはありません。');
});

it('挙式日を選ぶと「挙式当日です」を出す（#447）', async () => {
  const html = await renderCalendar('2028-06-10');
  expect(html).toContain('挙式当日です');
  expect(html).not.toContain('この日が期限のやることはありません。');
});

it('件数・要修正・済の札は日付の数字の下に置く（#447）', async () => {
  const html = await renderCalendar('2028-03-10');
  expect(html).toMatch(/>10<\/span><span aria-hidden="true" class="whitespace-nowrap rounded-full/);
  expect(html).toContain('min-w-11');
});

it('祝日・振替休日・国民の休日の名前を返し、平日は返さない', () => {
  expect(holidayName('2026-01-12')).toBe('成人の日');
  expect(holidayName('2026-03-20')).toBe('春分の日');
  expect(holidayName('2026-05-06')).toBe('振替休日');
  expect(holidayName('2026-09-22')).toBe('国民の休日');
  expect(holidayName('2026-09-23')).toBe('秋分の日');
  expect(holidayName('2027-03-22')).toBe('振替休日');
  expect(holidayName('2028-07-17')).toBe('海の日');
  expect(holidayName('2026-06-10')).toBeNull();
});

it('土曜は青、日曜と祝日は赤で示し、祝日名は読み上げ名と選択日の見出しに入る', async () => {
  const html = await renderCalendar('2028-02-11');
  expect(html).toContain('2028年2月11日（金）、建国記念の日');
  expect(html).toMatch(/leading-5 text-danger[^"]*">11</);
  expect(html).toMatch(/leading-5 text-link[^"]*">12</);
  expect(html).toContain('text-label text-danger">建国記念の日</span>');
});
