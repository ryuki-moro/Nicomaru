import { readPii } from '@/lib/crypto';
import { renderNotification, type TemplateVars } from '@/lib/notify/templates';
import type { D1Database } from '@cloudflare/workers-types';

/**
 * 新郎新婦の操作（チャットの投稿・やることの提出）を、案件の担当プランナー（有効な利用者）へアプリ内通知で知らせる。
 * 操作した人がその案件の新郎新婦でなければ何もしない。couple_message は、同じ案件の未読が残っていれば重ねない。
 * 元の操作の成否に影響させないよう、失敗は警告だけにして投げない。
 */
export async function notifyPlanner(
  db: D1Database,
  caseId: string,
  coupleUserId: string,
  type: 'couple_message' | 'task_submitted',
  linkPath: string,
  vars: Omit<TemplateVars, 'coupleName' | 'plannerName'> = {},
): Promise<void> {
  try {
    const sender = await db
      .prepare('SELECT full_name FROM couple_profiles WHERE case_id=? AND user_id=?')
      .bind(caseId, coupleUserId)
      .first<{ full_name: string }>();
    if (!sender) return;
    const { title, body } = renderNotification(type, {
      ...vars,
      coupleName: readPii(sender.full_name),
      plannerName: '',
    });
    const now = new Date().toISOString();
    const unreadGuard =
      type === 'couple_message'
        ? `AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.case_id=c.id AND n.recipient_user_id=c.primary_planner_id
          AND n.channel='in_app' AND n.notification_type='couple_message' AND n.read_at IS NULL)`
        : '';
    await db
      .prepare(
        `INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,link_path,status,sent_at,created_at)
        SELECT ?,c.id,c.primary_planner_id,'in_app',?,?,?,?,'sent',?,? FROM wedding_cases c
        JOIN user_profiles p ON p.id=c.primary_planner_id AND p.status='active'
        WHERE c.id=? ${unreadGuard}`,
      )
      .bind(crypto.randomUUID(), type, title, body, linkPath, now, now, caseId)
      .run();
  } catch {
    console.warn('[notify] 担当プランナーへのお知らせを作れませんでした');
  }
}
