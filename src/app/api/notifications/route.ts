/**
 * GET /api/notifications — 通知一覧の取得（表6-6、Phase 2）。
 *
 * 正本: 基本設計書 Version 1.2 4-3 M05／N01／7-3。
 *
 * 範囲は RLS に委ねる（6-5「認証確認は JWT を検証し、その後の権限範囲は RLS に委譲する」）。
 * 範囲は「受信者本人／自式場の admin／自担当案件の planner」。system_admin は案件の通知を見ない。
 */
import { ok, route } from '@/lib/api/route';
import { requireRole } from '@/lib/auth/session';
import { LIST_PAGE_SIZE } from '@/lib/constants';
import { readOffset } from '@/lib/pagination';
export const runtime = 'nodejs';
export const GET = route(async (request: Request) => {
  const user = await requireRole('couple', 'planner', 'admin');
  const url = new URL(request.url);
  const offset = readOffset(url.searchParams.get('offset'));
  {
    const { localDB } = await import('@/lib/d1/runtime');
    const { listNotifications } = await import('@/lib/d1/notifications');
    const rows = await listNotifications(await localDB(), user, offset);
    return ok({
      items: rows.slice(0, LIST_PAGE_SIZE),
      offset,
      hasNext: rows.length > LIST_PAGE_SIZE,
    });
  }
});
