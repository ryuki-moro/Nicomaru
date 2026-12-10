/**
 * #457 新郎新婦ヘッダーのお知らせ未読表示と SkipLink。
 *   - CoupleLayout にスタッフ側と同じ SkipLink と MAIN_CONTENT_ID を配置する
 *   - 未確認のお知らせがあるとき、ヘッダーのベルアイコンに未読ドットと sr-only テキストを出す
 *   - 未読件数の取得に失敗してもレイアウト全体を壊さない
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';

const { getAppUser, localDB, countUnreadNotifications } = vi.hoisted(() => ({
  getAppUser: vi.fn(),
  localDB: vi.fn(),
  countUnreadNotifications: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  usePathname: () => '/mypage',
}));
vi.mock('@/lib/auth/session', () => ({ getAppUser }));
vi.mock('@/lib/d1/runtime', () => ({ localDB }));
vi.mock('@/lib/d1/notifications', () => ({ countUnreadNotifications }));

import CoupleLayout from '@/app/(couple)/layout';
import { AppHeader } from '@/components/layout/AppHeader';
import { MAIN_CONTENT_ID } from '@/components/layout/SkipLink';
import type { AppUser } from '@/lib/auth/session';

const coupleUser: AppUser = {
  id: 'couple-1',
  authUserId: 'auth-couple-1',
  role: 'couple',
  displayName: '山田 太郎・花子',
  venueId: 'venue-1',
  email: 'couple@example.com',
};

beforeEach(() => {
  vi.clearAllMocks();
  getAppUser.mockResolvedValue(coupleUser);
  localDB.mockResolvedValue({});
  countUnreadNotifications.mockResolvedValue(0);
});

describe('AppHeader のお知らせ未読表示', () => {
  it('未読がないときは未読ドットを出さず、読み上げ名「お知らせ」だけを付ける', () => {
    const html = renderToStaticMarkup(
      createElement(AppHeader, {
        role: 'couple',
        displayName: coupleUser.displayName,
        minimal: true,
        unreadNotifications: 0,
      }),
    );
    expect(html).toContain('href="/mypage/notifications"');
    expect(html).toContain('<span class="sr-only">お知らせ</span>');
    expect(html).not.toContain('bg-danger');
    expect(html).not.toContain('aria-label="お知らせ"');
  });

  it('未読があるときはベルアイコンに未読ドットと件数付きの sr-only テキストを出す', () => {
    const html = renderToStaticMarkup(
      createElement(AppHeader, {
        role: 'couple',
        displayName: coupleUser.displayName,
        minimal: true,
        unreadNotifications: 3,
      }),
    );
    expect(html).toContain('href="/mypage/notifications"');
    expect(html).toContain('title="お知らせ（未読3件）"');
    expect(html).toContain('<span class="sr-only">お知らせ（未読3件）</span>');
    expect(html).toMatch(/<span aria-hidden="true" class="[^"]*bg-danger[^"]*"><\/span>/);
    // aria-label を併用すると sr-only テキストが上書きされるため付けない
    expect(html).not.toContain('aria-label="お知らせ"');
  });

  it('スタッフロールではお知らせベル自体を表示しない', () => {
    const html = renderToStaticMarkup(
      createElement(AppHeader, {
        role: 'planner',
        displayName: '担当 プランナー',
        unreadNotifications: 5,
      }),
    );
    expect(html).not.toContain('/mypage/notifications');
    expect(html).not.toContain('お知らせ（未読');
  });
});

describe('CoupleLayout の SkipLink と未読件数連携', () => {
  it('スタッフ側と同じ SkipLink と MAIN_CONTENT_ID をヘッダー前と main に配置する', async () => {
    countUnreadNotifications.mockResolvedValue(2);
    const html = renderToStaticMarkup(
      await CoupleLayout({ children: createElement('p', null, 'テスト本文') }),
    );
    const skipIndex = html.indexOf(`href="#${MAIN_CONTENT_ID}"`);
    const headerIndex = html.indexOf('<header');
    const mainIndex = html.indexOf(`<main id="${MAIN_CONTENT_ID}"`);
    expect(skipIndex).toBeGreaterThan(-1);
    expect(headerIndex).toBeGreaterThan(skipIndex);
    expect(mainIndex).toBeGreaterThan(headerIndex);
    expect(html).toContain('本文へ移動');
    expect(html).toContain('<span class="sr-only">お知らせ（未読2件）</span>');
    expect(html).toContain('bg-danger');
    expect(html).toContain('テスト本文');
  });

  it('未読件数の取得で例外が起きても画面自体は通常どおり描画する', async () => {
    localDB.mockRejectedValue(new Error('D1 unavailable'));
    const html = renderToStaticMarkup(
      await CoupleLayout({ children: createElement('p', null, '本文そのまま') }),
    );
    expect(html).toContain(`href="#${MAIN_CONTENT_ID}"`);
    expect(html).toContain(`<main id="${MAIN_CONTENT_ID}"`);
    expect(html).toContain('<span class="sr-only">お知らせ</span>');
    expect(html).not.toContain('bg-danger');
    expect(html).toContain('本文そのまま');
  });
});

describe('countUnreadNotifications', () => {
  it('受信者本人かつ read_at IS NULL の件数を数値で返し、空なら 0 を返す', async () => {
    const actual =
      await vi.importActual<typeof import('@/lib/d1/notifications')>('@/lib/d1/notifications');
    const first = vi.fn().mockResolvedValueOnce({ n: 4 }).mockResolvedValueOnce(null);
    const bind = vi.fn().mockReturnValue({ first });
    const prepare = vi.fn().mockReturnValue({ bind });
    const db = { prepare } as unknown as D1Database;

    await expect(actual.countUnreadNotifications(db, coupleUser)).resolves.toBe(4);
    await expect(actual.countUnreadNotifications(db, coupleUser)).resolves.toBe(0);
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining('n.read_at IS NULL'));
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining('n.recipient_user_id=?'));
    expect(bind).toHaveBeenCalledWith('couple-1', 'couple-1');
  });
});
