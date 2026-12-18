/**
 * #870 プランナー側のお知らせ。
 *   - planner／admin のヘッダーにベルと未読の数を出す（system_admin には出さない）
 *   - お知らせ一覧は本人宛てを並べ、各項目は押すとその1件を開く（既読化して該当画面へ）フォーム
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getAppUser, requirePageUser, listOwnNotifications, countUnreadNotifications } = vi.hoisted(
  () => ({
    getAppUser: vi.fn(),
    requirePageUser: vi.fn(),
    listOwnNotifications: vi.fn(),
    countUnreadNotifications: vi.fn(),
  }),
);

vi.mock('next/navigation', () => ({ redirect: vi.fn(), usePathname: () => '/inbox' }));
vi.mock('@/lib/auth/session', () => ({ getAppUser, requirePageUser }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}) }));
vi.mock('@/lib/d1/notifications', () => ({ listOwnNotifications, countUnreadNotifications }));
vi.mock('@/app/(staff)/inbox/actions', () => ({ openNotificationAction: async () => {} }));
vi.mock('@/components/layout/TestRoleSwitcher', () => ({ TestRoleSwitcher: () => null }));

import StaffLayout from '@/app/(staff)/layout';
import InboxPage from '@/app/(staff)/inbox/page';
import { AppHeader } from '@/components/layout/AppHeader';

const planner = {
  id: 'planner-1',
  authUserId: 'auth-planner-1',
  role: 'planner' as const,
  displayName: '担当 プランナー',
  venueId: 'venue-1',
  email: 'planner@example.com',
};

beforeEach(() => {
  vi.clearAllMocks();
  getAppUser.mockResolvedValue(planner);
  requirePageUser.mockResolvedValue(planner);
  countUnreadNotifications.mockResolvedValue(0);
});

describe('スタッフのヘッダーのベル', () => {
  it('未読があるとベルに数を出し、読み上げ名に件数を入れる', () => {
    const html = renderToStaticMarkup(
      createElement(AppHeader, { role: 'planner', displayName: '担当', unreadNotifications: 3 }),
    );
    expect(html).toContain('href="/inbox"');
    expect(html).toContain('<span class="sr-only">お知らせ（未読3件）</span>');
    expect(html).toMatch(/<span aria-hidden="true" class="[^"]*">3<\/span>/);
  });

  it('100件以上は 99+ と出す', () => {
    const html = renderToStaticMarkup(
      createElement(AppHeader, { role: 'admin', displayName: '管理', unreadNotifications: 120 }),
    );
    expect(html).toMatch(/>99\+<\/span>/);
  });

  it('system_admin にはベルを出さない', () => {
    const html = renderToStaticMarkup(
      createElement(AppHeader, { role: 'system_admin', displayName: 'システム' }),
    );
    expect(html).not.toContain('/inbox');
  });

  it('StaffLayout は本人宛ての未読数を数えてヘッダーへ渡す', async () => {
    countUnreadNotifications.mockResolvedValue(2);
    const html = renderToStaticMarkup(await StaffLayout({ children: createElement('p') }));
    expect(countUnreadNotifications).toHaveBeenCalledWith({}, planner);
    expect(html).toContain('お知らせ（未読2件）');
  });

  it('StaffLayout は system_admin の未読を数えない', async () => {
    getAppUser.mockResolvedValue({ ...planner, role: 'system_admin' });
    await StaffLayout({ children: createElement('p') });
    expect(countUnreadNotifications).not.toHaveBeenCalled();
  });
});

describe('お知らせ一覧（/inbox）', () => {
  it('本人宛てを並べ、未読に目印を付け、押すとその1件を開くフォームにする', async () => {
    listOwnNotifications.mockResolvedValue([
      {
        id: 'n1',
        case_id: 'case-1',
        notification_type: 'info',
        title: '席次が提出されました',
        body: '新郎新婦から席次が提出されました。',
        read_at: null,
        created_at: '2026-12-18T00:00:00Z',
      },
      {
        id: 'n2',
        case_id: 'case-1',
        notification_type: 'info',
        title: '演出が提出されました',
        body: '本文',
        read_at: '2026-12-18T01:00:00Z',
        created_at: '2026-12-17T00:00:00Z',
      },
    ]);
    const html = renderToStaticMarkup(await InboxPage({ searchParams: Promise.resolve({}) }));
    expect(requirePageUser).toHaveBeenCalledWith('planner', 'admin');
    expect(html).toContain('<h1 class="page-title">お知らせ</h1>');
    expect(html).toContain('席次が提出されました');
    expect(html).toContain('name="id" value="n1"');
    expect(html).toContain('name="id" value="n2"');
    expect(html.match(/aria-label="未読"/g)).toHaveLength(1);
  });

  it('お知らせが無ければ空の案内を出す', async () => {
    listOwnNotifications.mockResolvedValue([]);
    const html = renderToStaticMarkup(await InboxPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('いまお知らせはありません。');
  });
});
