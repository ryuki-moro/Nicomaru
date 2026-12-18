import { readPii } from '@/lib/crypto';
import { renderNotification, type TemplateVars } from '@/lib/notify/templates';
import type { D1Database } from '@cloudflare/workers-types';

/**
 * 担当者の操作（やることの追加・席次の送付）を、案件の新郎新婦（有効な利用者）へアプリ内通知で知らせる。
 * 元の操作の成否に影響させないよう、失敗は警告だけにして投げない。
 */
export async function notifyCouples(
  db: D1Database,
  caseId: string,
  type: 'task_added' | 'seating_offered',
  linkPath: string,
  vars: Omit<TemplateVars, 'coupleName' | 'plannerName'> = {},
): Promise<void> {
  try {
    const { results } = await db
      .prepare(
        `SELECT cp.user_id,cp.full_name FROM couple_profiles cp
        JOIN user_profiles r ON r.id=cp.user_id AND r.status='active' AND r.role='couple' WHERE cp.case_id=?`,
      )
      .bind(caseId)
      .all<{ user_id: string; full_name: string }>();
    if (!results.length) return;
    const now = new Date().toISOString();
    await db.batch(
      results.map((r) => {
        const { title, body } = renderNotification(type, {
          ...vars,
          coupleName: readPii(r.full_name),
          plannerName: '',
        });
        return db
          .prepare(
            `INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,link_path,status,sent_at,created_at)
            VALUES (?,?,?,'in_app',?,?,?,?,'sent',?,?)`,
          )
          .bind(crypto.randomUUID(), caseId, r.user_id, type, title, body, linkPath, now, now);
      }),
    );
  } catch {
    console.warn('[notify] 新郎新婦へのお知らせを作れませんでした');
  }
}
