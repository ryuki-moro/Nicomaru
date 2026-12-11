/**
 * POST /api/internal/notifications-dispatch — 通知ディスパッチ（表6-6／6-12、Phase 2）。
 *
 * 正本: 基本設計書 Version 1.2 6-12 表6-12／6-9／付録D。
 *
 *   契機・頻度   : 日次
 *   対象範囲     : venue_id → case_id。期限N日前・期限超過を抽出し notifications を作成、
 *                  queued を送信
 *   失敗時の扱い : 送信失敗は notification_logs に failure を記録し、間隔を空けて再試行
 *   失敗の検知先 : notification_logs・S03
 *
 * 送信に失敗した通知は status を failed にし、次回以降の実行で間隔を空けて再び拾う（回数の上限あり）。
 * 二重送信を避けるため、同じ案件・同じ宿題・同じ宛先・同じ種別の通知はその日のうちに1通しか作らず、
 * 送信は行ごとの送信権を取ったワーカーだけが行う。失敗が残る実行は失敗として記録する。
 */
import { ok, route } from '@/lib/api/route';
export const runtime = 'nodejs';
interface TaskRow {
  id: string;
  title: string;
  due_date: string;
  status: string;
}
// 内部呼び出しはOriginではなく、共通wrapperで共有シークレットを検証する。
export const POST = route(
  async () => {
    {
      const { localDB } = await import('@/lib/d1/runtime');
      const { BatchFailure, runBatchD1 } = await import('@/lib/d1/batches');
      const { dispatchNotificationsD1 } = await import('@/lib/d1/notifications-dispatch');
      const db = await localDB();
      const outcome = await runBatchD1(db, 'notifications_dispatch', async () => {
        const result = await dispatchNotificationsD1(db);
        // 生成・送信の失敗は成功として記録せず、batch_runs と監視（失敗バッチの検知）に残す。
        if (result.failed > 0 || result.exhausted > 0 || result.generationFailed)
          throw new BatchFailure('通知の生成失敗・送信失敗があります', result);
        return result;
      });
      return ok({
        cases: outcome.targetCount,
        created: outcome.detail?.created,
        sent: outcome.detail?.sent,
        failed: outcome.detail?.failed,
      });
    }
  },
  { source: 'internal-cron' },
);
