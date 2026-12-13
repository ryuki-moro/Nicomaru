/**
 * 通知ディスパッチ定期処理の D1 版 (6-12 / 6-9)。
 * 期限当日・超過の未提出宿題について通知を作り (同じ宿題・宛先・種別・日は一意制約で1通)、
 * queued/pending/failed を送る。送信は行ごとの送信権 (claim_token・lease_until) を取った
 * 1ワーカーだけが行い、同時実行や再実行で二重に送らない。
 * 失敗は notification_logs に残し、間隔を空けて MAX_DELIVERY_ATTEMPTS 回まで再試行する。
 * LINE 連携は終了済みのため、新しい期限切れ通知は作成時点からメール宛てにする。
 * 旧データに残る line 指定も、ディスパッチ時にメールへ切り替えて送る。
 */
import type { D1Database } from '@cloudflare/workers-types';

import { UNSUBMITTED_TASK_STATUSES } from '@/lib/constants';
import { readPii } from '@/lib/crypto';
import { todayInJst } from '@/lib/format';
import { renderNotification, type NotificationType } from '@/lib/notify/templates';
import { notificationUrl } from '@/lib/services/notifications';
import { daysBetween } from '@/lib/services/schedule';
import { forEachActiveCaseD1 } from './batches';
import { deliverMail } from './mailbox';
import {
  NOTIFICATION_LEASE_MS,
  getNotificationSettingsD1,
  recordNotificationLog,
} from './notifications';
import { announceSystemMessage } from './system-messages';

interface NotificationRowD1 {
  id: string;
  case_id: string;
  recipient_user_id: string;
  channel: string;
  notification_type: string;
  title: string;
  body: string;
  link_path: string | null;
  attempt_count: number;
}

/** 1通あたりの送信試行の上限。超えたら自動では再送せず、失敗のまま残して検知に回す。 */
export const MAX_DELIVERY_ATTEMPTS = 8;
const MAX_RETRY_DELAY_SECONDS = 3600;

// 送信に失敗した通知（next_attempt_at あり）は、送信中に既読化されていても再試行する。
const CLAIMABLE = `(status IN ('queued','pending','failed')
    OR (status='read' AND sent_at IS NULL AND channel<>'in_app' AND next_attempt_at IS NOT NULL))
  AND (lease_until IS NULL OR lease_until<=?)
  AND (next_attempt_at IS NULL OR next_attempt_at<=?)
  AND attempt_count<?`;

/** 送信権を取る。他のワーカーが送信中・再試行の時刻前・試行上限なら null。 */
async function claimNotification(db: D1Database, id: string, claimToken: string) {
  const now = new Date();
  return db
    .prepare(
      `UPDATE notifications SET claim_token=?,lease_until=?,attempt_count=attempt_count+1
    WHERE id=? AND ${CLAIMABLE}
    RETURNING id,case_id,recipient_user_id,channel,notification_type,title,body,link_path,attempt_count`,
    )
    .bind(
      claimToken,
      new Date(now.getTime() + NOTIFICATION_LEASE_MS).toISOString(),
      id,
      now.toISOString(),
      now.toISOString(),
      MAX_DELIVERY_ATTEMPTS,
    )
    .first<NotificationRowD1>();
}

/** 送信権を持つワーカーだけが結果を書ける。既読化とは競合させず、既読は維持する。 */
async function finishNotification(
  db: D1Database,
  row: NotificationRowD1,
  claimToken: string,
  result: { status: 'sent' | 'failed' | 'cancelled'; channel?: string },
) {
  const now = new Date();
  const retryDelay = Math.min(MAX_RETRY_DELAY_SECONDS, 60 * 2 ** (row.attempt_count - 1));
  await db
    .prepare(
      `UPDATE notifications SET channel=COALESCE(?,channel),
    status=CASE WHEN read_at IS NOT NULL AND ?<>'cancelled' THEN 'read' ELSE ? END,
    sent_at=CASE WHEN ?='sent' THEN ? ELSE sent_at END,
    next_attempt_at=CASE WHEN ?='failed' THEN ? ELSE NULL END,
    claim_token=NULL,lease_until=NULL
    WHERE id=? AND claim_token=?`,
    )
    .bind(
      result.channel ?? null,
      result.status,
      result.status,
      result.status,
      now.toISOString(),
      result.status,
      new Date(now.getTime() + retryDelay * 1000).toISOString(),
      row.id,
      claimToken,
    )
    .run();
}

export async function dispatchOneD1(
  db: D1Database,
  row: NotificationRowD1,
  claimToken: string,
): Promise<{ delivered: boolean }> {
  const recipient = await db
    .prepare(
      'SELECT u.email AS email, p.status AS status FROM user_profiles p JOIN "user" u ON u.id=p.id WHERE p.id=?',
    )
    .bind(row.recipient_user_id)
    .first<{ email: string; status: string }>();
  if (!recipient || recipient.status !== 'active') {
    await finishNotification(db, row, claimToken, { status: 'cancelled' });
    return { delivered: false };
  }
  if (row.channel === 'in_app') {
    await finishNotification(db, row, claimToken, { status: 'sent' });
    return { delivered: true };
  }
  // line は終了済みのためメールへ倒す。それ以外 (email) もメールで送る。
  const url = notificationUrl(row.link_path);
  const body = url
    ? `${row.body}
マイページで確認する: ${url}`
    : row.body;
  const result = await deliverMail(
    db,
    {
      kind: 'notification',
      email: recipient.email,
      subject: row.title,
      text: body,
    },
    // 結果が分からない失敗の再試行でも、Resend には同じ要求として届ける。
    { idempotencyKey: `notification:${row.id}` },
  );
  await finishNotification(db, row, claimToken, {
    status: result.delivered ? 'sent' : 'failed',
    channel: 'email',
  });
  try {
    await recordNotificationLog(db, {
      notificationId: row.id,
      provider: 'email',
      status: result.delivered ? 'success' : 'failure',
      attemptNo: row.attempt_count,
      response: { delivered: result.delivered, reason: result.reason ?? result.skippedReason },
    });
  } catch {
    console.warn('[d1-dispatch] 送信ログを保存できませんでした', row.id);
  }
  return { delivered: result.delivered };
}

export async function dispatchNotificationsD1(db: D1Database) {
  const today = todayInJst();
  const dayStartUtc = new Date(`${today}T00:00:00+09:00`).toISOString();
  let created = 0;
  let sent = 0;
  let failed = 0;
  let exhausted = 0;
  let generationFailed = false;
  const failedCaseIds: string[] = [];

  // 生成が途中で失敗しても、すでにある未送信・再試行待ちの送信は止めない。
  // 作成済みの通知は一意制約で保たれ、次の実行は同じ宿題を二重に作らず続きから作る。
  // 1件の案件の失敗で他の案件の通知が作られなくならないよう、案件ごとに失敗を閉じ込める。
  const generateForCase = async (caseId: string, venueId: string) => {
    const settings = await getNotificationSettingsD1(db, venueId);
    const daysBefore = settings.dueReminderDaysBefore;

    const { results: profiles } = await db
      .prepare(
        'SELECT user_id, full_name FROM couple_profiles WHERE case_id=? AND user_id IS NOT NULL',
      )
      .bind(caseId)
      .all<{ user_id: string; full_name: string }>();
    if (!profiles.length) return;
    const recipients = profiles.map((p) => ({ userId: p.user_id, name: readPii(p.full_name) }));

    const planner = await db
      .prepare(
        'SELECT u.name AS display_name FROM wedding_cases c JOIN "user" u ON u.id=c.primary_planner_id WHERE c.id=?',
      )
      .bind(caseId)
      .first<{ display_name: string }>();
    const plannerName = planner?.display_name ?? '';

    const { results: tasks } = await db
      .prepare(
        `SELECT id,title,due_date,status FROM case_tasks WHERE case_id=? AND status IN (${UNSUBMITTED_TASK_STATUSES.map(() => '?').join(',')})`,
      )
      .bind(caseId, ...UNSUBMITTED_TASK_STATUSES)
      .all<{ id: string; title: string; due_date: string; status: string }>();

    for (const task of tasks) {
      const dueDate = task.due_date.slice(0, 10);
      const remaining = daysBetween(dueDate as never, today as never);
      let type: NotificationType | null = null;
      if (remaining < 0) type = 'overdue';
      else if (remaining === daysBefore) type = 'due_reminder';
      if (!type) continue;

      // チャットへは通知より1段静かに流す: 期限が近い知らせは1日1回、期限切れは最初の1回だけ
      await announceSystemMessage(
        db,
        caseId,
        type === 'overdue' ? 'task_overdue' : 'task_due_soon',
        [{ type: 'task', id: task.id }],
        null,
        {
          dedupeKey:
            type === 'overdue' ? `overdue:${task.id}:${dueDate}` : `due_soon:${task.id}:${today}`,
        },
      );

      for (const recipient of recipients) {
        // この変更より前に作られた通知は宿題IDを持たない。切替日に同じ通知を重ねて作らない。
        const legacy = await db
          .prepare(
            'SELECT id FROM notifications WHERE case_id=? AND recipient_user_id=? AND notification_type=? AND task_id IS NULL AND created_at>=? LIMIT 1',
          )
          .bind(caseId, recipient.userId, type, dayStartUtc)
          .first();
        if (legacy) continue;
        const rendered = renderNotification(type, {
          coupleName: recipient.name,
          plannerName,
          taskName: task.title,
          dueDate,
          daysLeft: Math.max(remaining, 0),
        });
        const r = await db
          .prepare(
            'INSERT OR IGNORE INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,link_path,status,created_at,task_id,event_on) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          )
          .bind(
            crypto.randomUUID(),
            caseId,
            recipient.userId,
            type === 'overdue' ? 'email' : 'in_app',
            type,
            rendered.title,
            rendered.body,
            `/mypage/tasks/${task.id}`,
            'queued',
            new Date().toISOString(),
            task.id,
            today,
          )
          .run();
        if (r.meta.changes) created += 1;
      }
    }
  };
  const processed = await forEachActiveCaseD1(db, async (caseId, venueId) => {
    try {
      await generateForCase(caseId, venueId);
    } catch (error) {
      failedCaseIds.push(caseId);
      console.error('[d1-dispatch] 案件の通知の生成に失敗しました', caseId, error);
    }
  }).catch((error: unknown) => {
    generationFailed = true;
    console.error('[d1-dispatch] 通知の生成に失敗しました', error);
    return 0;
  });
  if (failedCaseIds.length) generationFailed = true;

  const now = new Date().toISOString();
  const { results: queued } = await db
    .prepare(`SELECT id FROM notifications WHERE ${CLAIMABLE} ORDER BY created_at LIMIT 500`)
    .bind(now, now, MAX_DELIVERY_ATTEMPTS)
    .all<{ id: string }>();
  for (const candidate of queued) {
    const claimToken = crypto.randomUUID();
    let row: NotificationRowD1 | null = null;
    try {
      row = await claimNotification(db, candidate.id, claimToken);
      // 他のワーカーが送信中、または既に結果が出ている通知は触らない。
      if (!row) continue;
      const result = await dispatchOneD1(db, row, claimToken);
      if (result.delivered) sent += 1;
      else {
        failed += 1;
        if (row.attempt_count >= MAX_DELIVERY_ATTEMPTS) exhausted += 1;
      }
    } catch (error) {
      failed += 1;
      console.error('[d1-dispatch] 通知を送信できませんでした', candidate.id, error);
      if (row) {
        if (row.attempt_count >= MAX_DELIVERY_ATTEMPTS) exhausted += 1;
        // 失敗を確定して送信権を返す。これも失敗したら、送信権の期限切れで次の実行が引き取る。
        await finishNotification(db, row, claimToken, { status: 'failed' }).catch(() => {});
      }
    }
  }
  const detail = {
    created,
    sent,
    failed,
    exhausted,
    generationFailed,
    failedCases: failedCaseIds.length,
    firstFailedCaseId: failedCaseIds[0] ?? null,
  };
  return { targetCount: processed, detail, created, sent, failed, exhausted, generationFailed };
}
