import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { UserTable, type UserListRow } from '@/app/(staff)/users/UserTable';

const row = (over: Partial<UserListRow>): UserListRow => ({
  id: 'planner-1',
  displayName: '担当 花子',
  email: 'planner@example.test',
  role: 'planner',
  status: 'active',
  venueName: null,
  manageable: true,
  ...over,
});

describe('利用者一覧の名前（#751）', () => {
  it('変更画面を開ける人だけをリンクにし、開けない人は文字だけで出す', () => {
    const html = renderToStaticMarkup(
      createElement(UserTable, {
        rows: [
          row({}),
          row({ id: 'admin-1', displayName: '管理 太郎', role: 'admin', manageable: false }),
        ],
        showVenue: false,
        currentUserId: 'admin-1',
      }),
    );

    expect(html).toMatch(/<a[^>]*href="\/users\/planner-1"[^>]*>担当 花子<\/a>/);
    expect(html).not.toContain('/users/admin-1');
    expect(html).toContain('<td>管理 太郎<span');
    expect(html).toContain('ご自身');
  });
});
