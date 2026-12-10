import { describe, expect, it } from 'vitest';

import {
  submittedListHref,
  taskBackHref,
  taskDetailHref,
  taskListHref,
} from '@/app/(couple)/mypage/tasks/taskLinks';
import { isCoupleNavActive } from '@/components/couple/coupleNavActive';
import { DASHBOARD_CRUMB, homeCrumbFor, visibleCrumbs } from '@/components/layout/breadcrumbItems';

const TASK_ID = '00000000-0000-4000-8000-000000000001';

describe('宿題詳細（M03）の戻り先', () => {
  it('月表示から開いた宿題は同じ日付に戻る', () => {
    const url = new URL(
      taskDetailHref(TASK_ID, { calendarDate: '2028-02-29' }),
      'https://app.test',
    );
    expect(taskBackHref(Object.fromEntries(url.searchParams))).toBe(
      '/mypage/timeline?view=calendar&date=2028-02-29',
    );
    expect(taskBackHref({ from: 'calendar', date: '2027-02-29' })).toBe(
      '/mypage/timeline?view=calendar',
    );
  });

  it('入口を from に載せる。宿題一覧からは付けない', () => {
    expect(taskDetailHref(TASK_ID)).toBe(`/mypage/tasks/${TASK_ID}`);
    expect(taskDetailHref(TASK_ID, 'home')).toBe(`/mypage/tasks/${TASK_ID}?from=home`);
    expect(taskDetailHref(TASK_ID, 'timeline')).toBe(`/mypage/tasks/${TASK_ID}?from=timeline`);
  });

  it('宿題一覧から開くときは、いまのタブとページを載せる（既定値は省く）', () => {
    expect(taskDetailHref(TASK_ID, { tab: 'upcoming', page: 1 })).toBe(`/mypage/tasks/${TASK_ID}`);
    expect(taskDetailHref(TASK_ID, { tab: 'needs_fix', page: 1 })).toBe(
      `/mypage/tasks/${TASK_ID}?tab=needs_fix`,
    );
    expect(taskDetailHref(TASK_ID, { tab: 'needs_fix', page: 2 })).toBe(
      `/mypage/tasks/${TASK_ID}?tab=needs_fix&page=2`,
    );
    expect(taskDetailHref(TASK_ID, { tab: 'upcoming', page: 3 })).toBe(
      `/mypage/tasks/${TASK_ID}?page=3`,
    );
  });

  it('「戻る」は来た画面へ。from がなければ宿題一覧', () => {
    expect(taskBackHref({ from: 'home' })).toBe('/mypage');
    expect(taskBackHref({ from: 'timeline' })).toBe('/mypage/timeline');
    expect(taskBackHref({})).toBe('/mypage/tasks');
    expect(taskBackHref()).toBe('/mypage/tasks');
  });

  it('宿題一覧から来たときは、同じタブ・同じページへ戻る', () => {
    expect(taskBackHref({ tab: 'needs_fix' })).toBe('/mypage/tasks?tab=needs_fix');
    expect(taskBackHref({ tab: 'needs_fix', page: '2' })).toBe(
      '/mypage/tasks?tab=needs_fix&page=2',
    );
    expect(taskBackHref({ page: '2' })).toBe('/mypage/tasks?page=2');
  });

  it('なくなった絞り込み（すべて・未着手など）で戻ると、既定の「これから」へ寄せる', () => {
    expect(taskBackHref({ tab: 'all' })).toBe('/mypage/tasks');
    expect(taskBackHref({ tab: 'not_started', page: '2' })).toBe('/mypage/tasks?page=2');
  });

  it('詳細の URL から戻ると、一覧へ渡したときと同じ URL になる', () => {
    const state = { tab: 'done', page: 4 };
    const detail = new URL(taskDetailHref(TASK_ID, state), 'https://app.example.test');
    const back = taskBackHref(Object.fromEntries(detail.searchParams));
    expect(back).toBe('/mypage/tasks?tab=done&page=4');
  });

  it.each([
    'https://evil.example.test',
    '//evil.example.test',
    '/mypage/account',
    'toString',
    '__proto__',
  ])('決まったキー以外（%s）は宿題一覧の初期表示へ寄せる', (from) => {
    expect(taskBackHref({ from })).toBe('/mypage/tasks');
    expect(taskBackHref({ from, tab: 'needs_fix', page: '2' })).toBe('/mypage/tasks');
  });

  it('from が複数あるときは宿題一覧の初期表示へ寄せる', () => {
    expect(taskBackHref({ from: ['home', 'timeline'] })).toBe('/mypage/tasks');
  });

  it.each([
    ['存在しないタブ', { tab: 'deleted' }, '/mypage/tasks'],
    ['外のURL', { tab: 'https://evil.example.test' }, '/mypage/tasks'],
    ['タブが複数', { tab: ['needs_fix', 'confirmed'] }, '/mypage/tasks'],
    ['ページが0', { tab: 'needs_fix', page: '0' }, '/mypage/tasks?tab=needs_fix'],
    ['ページが数字でない', { page: '2abc' }, '/mypage/tasks'],
    ['ページが負', { page: '-1' }, '/mypage/tasks'],
    ['ページが大きすぎる', { page: '99999999999' }, '/mypage/tasks'],
  ])('無効な戻り先（%s）は一覧の初期表示へ寄せる', (_label, query, expected) => {
    expect(taskBackHref(query)).toBe(expected);
  });

  it('一覧の URL は既定値を省き、タブ・ページを載せる', () => {
    expect(taskListHref()).toBe('/mypage/tasks');
    expect(taskListHref({ tab: 'upcoming', page: 1 })).toBe('/mypage/tasks');
    expect(taskListHref({ tab: 'waived', page: 2 })).toBe('/mypage/tasks?tab=waived&page=2');
  });

  it('提出後は、提出した宿題の ID だけを付けて一覧へ戻る', () => {
    expect(submittedListHref(TASK_ID)).toBe(`/mypage/tasks?submitted=${TASK_ID}`);
  });
});

describe('新郎新婦の下部ナビの現在地', () => {
  const home = { href: '/mypage', children: ['/mypage/notifications'] };
  const tasks = { href: '/mypage/tasks' };

  it('ホームは /mypage と子画面（お知らせ）だけで現在地になる', () => {
    expect(isCoupleNavActive(home, '/mypage')).toBe(true);
    expect(isCoupleNavActive(home, '/mypage/notifications')).toBe(true);
    expect(isCoupleNavActive(home, '/mypage/tasks')).toBe(false);
  });

  it('宿題は配下の詳細でも現在地になるが、名前が似た別のパスには当たらない', () => {
    expect(isCoupleNavActive(tasks, '/mypage/tasks')).toBe(true);
    expect(isCoupleNavActive(tasks, `/mypage/tasks/${TASK_ID}`)).toBe(true);
    expect(isCoupleNavActive(tasks, '/mypage/tasksx')).toBe(false);
  });
});

describe('プランナー側のパンくずの起点', () => {
  it('ロールの着地点から始める', () => {
    expect(homeCrumbFor('planner')).toEqual({ label: '案件一覧', href: '/cases' });
    expect(homeCrumbFor('admin')).toEqual({ label: 'ダッシュボード', href: '/dashboard' });
    expect(homeCrumbFor('system_admin')).toEqual({ label: 'ダッシュボード', href: '/dashboard' });
  });
});

describe('パンくずに表示する項目', () => {
  it('ダッシュボードから始まる階層はそのまま出す', () => {
    const items = [DASHBOARD_CRUMB, { label: '式場一覧', href: '/venues' }, { label: '式場A' }];
    expect(visibleCrumbs(items)).toEqual(items);
  });

  it('起点と次が同じ画面名なら起点を省く', () => {
    const items = [
      { label: '案件一覧', href: '/cases' },
      { label: '案件一覧', href: '/cases' },
      { label: 'A-001' },
    ];
    expect(visibleCrumbs(items)).toEqual(items.slice(1));
  });

  it('1階層目（起点と現在地だけ）では出さない', () => {
    expect(visibleCrumbs([DASHBOARD_CRUMB, { label: '案件一覧' }])).toEqual([]);
    expect(visibleCrumbs([DASHBOARD_CRUMB, { label: '提出物確認' }])).toEqual([]);
    expect(visibleCrumbs([homeCrumbFor('system_admin'), { label: '職員管理' }])).toEqual([]);
  });

  it('2階層目以下は今までどおり出す', () => {
    const items = [
      DASHBOARD_CRUMB,
      { label: '提出物確認', href: '/submissions' },
      { label: '席次表の提出' },
    ];
    expect(visibleCrumbs(items)).toEqual(items);
  });

  it('現在地だけになるなら見出しと重なるので出さない', () => {
    expect(visibleCrumbs([{ label: '案件一覧', href: '/cases' }, { label: '案件一覧' }])).toEqual(
      [],
    );
    expect(visibleCrumbs([{ label: 'ダッシュボード' }])).toEqual([]);
  });
});
