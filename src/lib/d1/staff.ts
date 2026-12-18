import type { AppUser } from '@/lib/auth/session';
import {
  INVITE_LINK_TTL_HOURS,
  LIST_PAGE_SIZE,
  ROLE_LABEL,
  type Role,
  type UserStatus,
} from '@/lib/constants';
import { encryptPii, normalizeEmail, readPii } from '@/lib/crypto';
import { conflict, forbidden, notFound, unprocessable } from '@/lib/errors';
import { passwordSetupMessage } from '@/lib/notify/mailer';
import type { userCreateSchema, userUpdateWithActionSchema } from '@/lib/validation';
import type { D1Database } from '@cloudflare/workers-types';
import type { z } from 'zod';
import { createD1Auth, passwordLink } from './auth';
import { deliverMail, LOCAL_CAPTURED } from './mailbox';

// 操作者の役割・所属・停止状態は毎回DBの現在値で判定する。t は対象の user_profiles。
const visible = `EXISTS (SELECT 1 FROM user_profiles a WHERE a.id=? AND a.status='active'
  AND t.role IN ('planner','admin') AND (a.role='system_admin' OR (a.role='admin' AND t.venue_id=a.venue_id)))`;
const manageable = `EXISTS (SELECT 1 FROM user_profiles a WHERE a.id=? AND a.status='active' AND (
  (a.role='system_admin' AND t.role IN ('planner','admin'))
  OR (a.role='admin' AND t.role='planner' AND t.venue_id=a.venue_id)))`;
const RESET_PREFIX = 'reset-password:';
const linkExpired = () =>
  unprocessable('このリンクは使用済みか、有効期限が切れています。お手数ですが再度お手続きください');

export interface D1StaffRow {
  id: string;
  display_name: string;
  email: string;
  phone: string | null;
  role: Role;
  venue_id: string | null;
  venue_name: string | null;
  status: UserStatus;
  version: number;
  created_at: string;
}
interface Stored extends Omit<D1StaffRow, 'phone' | 'created_at'> {
  phone: string | null;
  created_at: string | number;
}
const toRow = (row: Stored): D1StaffRow => ({
  ...row,
  phone: row.phone ? readPii(row.phone) : null,
  created_at: new Date(Number(row.created_at) || row.created_at).toISOString(),
});
const columns = `t.id,u.name AS display_name,u.email,t.phone,t.role,t.venue_id,v.name AS venue_name,t.status,t.version,u.createdAt AS created_at`;
const source = `FROM user_profiles t JOIN "user" u ON u.id=t.id LEFT JOIN venues v ON v.id=t.venue_id`;
const select = `SELECT ${columns} ${source}`;

/** 見える範囲は編集できる範囲より広い（式場管理者には自分や同僚の管理者も見える）ため、行ごとに manageable を返す。 */
export async function listStaff(
  db: D1Database,
  actor: AppUser,
  options: { keyword?: string | null; page?: number; venueId?: string | null },
) {
  const keyword = (options.keyword ?? '').trim().slice(0, 100);
  const like = `%${keyword.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const page = Math.max(options.page ?? 1, 1);
  const result = await db
    .prepare(
      `SELECT ${columns},${manageable} AS manageable ${source} WHERE ${visible} AND t.status<>'deleted' AND (?='' OR u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')
      AND (? IS NULL OR t.venue_id=?) ORDER BY t.role,u.name,t.id LIMIT ? OFFSET ?`,
    )
    .bind(
      actor.id,
      actor.id,
      keyword,
      like,
      like,
      options.venueId ?? null,
      options.venueId ?? null,
      LIST_PAGE_SIZE + 1,
      (page - 1) * LIST_PAGE_SIZE,
    )
    .all<Stored & { manageable: number }>();
  const rows = result.results.map((row) => ({ ...toRow(row), manageable: row.manageable === 1 }));
  return { rows: rows.slice(0, LIST_PAGE_SIZE), hasNext: rows.length > LIST_PAGE_SIZE };
}

/** 本人がパスワードを一度でも設定したか（credential の account があるか）。 */
export async function hasPasswordSet(db: D1Database, userId: string) {
  const row = await db
    .prepare(
      "SELECT 1 AS ok FROM account WHERE userId=? AND providerId='credential' AND password IS NOT NULL",
    )
    .bind(userId)
    .first();
  return row !== null;
}

/** 初回設定待ちの人ごとに、設定リンクが期限切れか返す。リンクが残っていない人も期限切れ。 */
export async function expiredInviteIds(db: D1Database, userIds: string[]) {
  if (userIds.length === 0) return new Set<string>();
  const marks = userIds.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT value AS user_id,expiresAt FROM verification WHERE identifier LIKE '${RESET_PREFIX}%' AND value IN (${marks})`,
    )
    .bind(...userIds)
    .all<{ user_id: string; expiresAt: string | number }>();
  const now = Date.now();
  const valid = new Set(
    results
      .filter(({ expiresAt }) => new Date(Number(expiresAt) || expiresAt).getTime() > now)
      .map((row) => row.user_id),
  );
  return new Set(userIds.filter((id) => !valid.has(id)));
}

export async function listVenues(db: D1Database) {
  return (
    await db
      .prepare('SELECT id,name FROM venues ORDER BY name,id')
      .all<{ id: string; name: string }>()
  ).results;
}

export async function venueName(db: D1Database, venueId: string | null) {
  if (!venueId) return null;
  return (
    (await db.prepare('SELECT name FROM venues WHERE id=?').bind(venueId).first<{ name: string }>())
      ?.name ?? null
  );
}

/** 管理対象でない利用者は存在も明かさず404にする。 */
export async function managedStaff(db: D1Database, actor: AppUser, id: string) {
  const row = await db
    .prepare(`${select} WHERE t.id=? AND ${manageable}`)
    .bind(id, actor.id)
    .first<Stored>();
  if (!row) throw notFound();
  return toRow(row);
}

/** U04 の引き継ぎに必要な担当件数と候補。 */
export async function handoverOptions(db: D1Database, target: D1StaffRow) {
  const count = await db
    .prepare(
      'SELECT count(*) AS n FROM wedding_cases WHERE primary_planner_id=? AND archived_at IS NULL',
    )
    .bind(target.id)
    .first<{ n: number }>();
  const successors = (
    await db
      .prepare(
        `SELECT t.id,u.name AS displayName FROM user_profiles t JOIN "user" u ON u.id=t.id
        WHERE t.role IN ('planner','admin') AND t.status='active' AND t.venue_id=? AND t.id<>? ORDER BY u.name,t.id`,
      )
      .bind(target.venue_id, target.id)
      .all<{ id: string; displayName: string }>()
  ).results;
  return { assignedCaseCount: count?.n ?? 0, successors };
}

/** 同じ batch の更新が成立したときだけ記録する。 */
const audit = (
  db: D1Database,
  actorId: string,
  action: string,
  targetId: string,
  detail: object,
  condition: string,
  args: unknown[],
) =>
  db
    .prepare(
      `INSERT INTO audit_logs(actor_id,action,target_type,target_id,detail) SELECT ?,?,'user_profiles',?,? WHERE ${condition}`,
    )
    .bind(actorId, action, targetId, JSON.stringify(detail), ...args);

const revokeLinks = (db: D1Database, userId: string, condition: string, args: unknown[]) =>
  db
    .prepare(
      `DELETE FROM verification WHERE value=? AND identifier LIKE '${RESET_PREFIX}%' AND ${condition}`,
    )
    .bind(userId, ...args);

/** 初回設定リンクを72時間で発行する。形式は better-auth の再設定トークンと同じで、古いリンクは失効させる。 */
async function sendSetupLink(
  db: D1Database,
  target: { id: string; email: string; displayName: string; role: Role; venueId: string | null },
  isResend: boolean,
) {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  await revokeLinks(db, target.id, '1', []).run();
  const { internalAdapter } = await createD1Auth(db).$context;
  await internalAdapter.createVerificationValue({
    identifier: `${RESET_PREFIX}${token}`,
    value: target.id,
    expiresAt: new Date(Date.now() + INVITE_LINK_TTL_HOURS * 3600 * 1000),
  });
  const url = passwordLink('invite', token);
  const message = passwordSetupMessage({
    to: target.email,
    displayName: target.displayName,
    roleLabel: ROLE_LABEL[target.role],
    isAdmin: target.role === 'admin',
    venueName: await venueName(db, target.venueId),
    actionLink: url,
    isResend,
  });
  const sent = await deliverMail(db, { kind: 'password', email: target.email, url, ...message });
  // ローカル検証・デモでは受信箱への保存を送れたものとして扱う（/dev/mailbox で読める）。
  const captured = !sent.delivered && sent.skippedReason === LOCAL_CAPTURED;
  return { delivered: sent.delivered || captured, captured };
}

export async function createStaff(
  db: D1Database,
  actor: AppUser,
  input: z.infer<typeof userCreateSchema>,
) {
  // 表4-19: 種別と所属は呼び出し元のロールで決め、画面の入力で選ばせない。
  const role: Role = actor.role === 'admin' ? 'planner' : 'admin';
  const venueId = actor.role === 'admin' ? actor.venueId : (input.venueId ?? null);
  const venueField = [{ field: 'venueId', reason: '登録先の式場を指定してください' }];
  if (!venueId) throw unprocessable('所属式場が特定できません', venueField);
  if (!(await venueName(db, venueId))) throw unprocessable('所属式場が特定できません', venueField);
  const email = normalizeEmail(input.email);
  const duplicate = () =>
    db
      .prepare(
        'SELECT p.status FROM "user" u LEFT JOIN user_profiles p ON p.id=u.id WHERE u.email=?',
      )
      .bind(email)
      .first<{ status: string | null }>();
  const duplicated = async () => {
    const found = await duplicate();
    if (!found) return;
    throw conflict(
      found.status === 'deleted'
        ? 'このメールアドレスは削除済みの利用者が使っているため、別のメールアドレスで登録してください'
        : 'このメールアドレスは既に登録されています',
    );
  };
  await duplicated();
  const id = crypto.randomUUID(),
    now = Date.now();
  const permitted = `EXISTS (SELECT 1 FROM user_profiles a WHERE a.id=? AND a.status='active'
    AND ((a.role='admin' AND a.venue_id=? AND ?='planner') OR (a.role='system_admin' AND ?='admin')))`;
  const created = 'EXISTS (SELECT 1 FROM "user" WHERE id=?)';
  const results = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) SELECT ?,?,?,0,?,? WHERE ${permitted} RETURNING id`,
      )
      .bind(id, input.displayName, email, now, now, actor.id, venueId, role, role),
    db
      .prepare(
        `INSERT INTO user_profiles(id,venue_id,role,status,phone) SELECT ?,?,?,'invited',? WHERE ${created}`,
      )
      .bind(id, venueId, role, input.phone ? encryptPii(input.phone) : null, id),
    audit(db, actor.id, 'user.create', id, { role, venue_id: venueId }, created, [id]),
  ]);
  if (!results[0].results.length) {
    await duplicated();
    throw forbidden();
  }
  const sent = await sendSetupLink(
    db,
    { id, email, displayName: input.displayName, role, venueId },
    false,
  );
  return {
    user: { id, displayName: input.displayName, email, role, status: 'invited' as const },
    mailDelivered: sent.delivered,
    mailCaptured: sent.captured,
  };
}

export async function updateStaff(
  db: D1Database,
  actor: AppUser,
  id: string,
  input: z.infer<typeof userUpdateWithActionSchema>,
) {
  const target = await managedStaff(db, actor, id);
  if (target.status === 'deleted') throw notFound();
  let status = input.status ?? target.status;
  // パスワードを一度も設定していない停止中の人だけは、初回設定待ちに戻せる。
  const neverSetPassword = target.status === 'suspended' && !(await hasPasswordSet(db, id));
  // 設定済みのパスワードと状態が食い違うため、それ以外の人を「初回設定待ち」に変えない。
  if (status === 'invited' && target.status !== 'invited' && !neverSetPassword)
    throw unprocessable('初回設定待ち以外の利用者を、初回設定待ちに変えることはできません');
  // 利用中になるのは、本人がパスワードを設定したときだけ。管理側からは変えられない。
  if (status === 'active' && target.status === 'invited')
    throw unprocessable('初回設定待ちの人は、本人がパスワードを設定するまで利用中にできません');
  // パスワードの無い利用中アカウントを作らない。停止を解くときは初回設定待ちに戻す。
  if (status === 'active' && neverSetPassword) status = 'invited';
  // 書き込み前に判定し、途中まで反映してから422を返さない。
  if (input.resendInviteLink && status !== 'invited')
    throw unprocessable(
      '初回パスワード設定リンクを再送できるのは、まだ設定が済んでいない利用者だけです',
    );
  const email = input.email === undefined ? target.email : normalizeEmail(input.email);
  if (
    email !== target.email &&
    (await db.prepare('SELECT 1 FROM "user" WHERE email=? AND id<>?').bind(email, id).first())
  )
    throw conflict('このメールアドレスは既に登録されています');
  const displayName = input.displayName ?? target.display_name;
  const phone = input.phone === undefined ? target.phone : (input.phone ?? null);
  // 読んだ時点の version と一致するときだけ書く。他の操作（停止など）を古い値で上書きしない。
  // batch は1トランザクションなので、version を上げる文を最後に置けば他の文は同じ状態を見る。
  const applied = `EXISTS (SELECT 1 FROM user_profiles t WHERE t.id=? AND t.version=? AND t.status<>'deleted' AND ${manageable})`;
  const appliedArgs = [id, target.version, actor.id];
  const changed = [
    input.displayName !== undefined && displayName !== target.display_name && 'display_name',
    email !== target.email && 'email',
    input.phone !== undefined && phone !== target.phone && 'phone',
    status !== target.status && 'status',
  ].filter(Boolean);
  const statements = [
    db
      .prepare(
        `UPDATE "user" SET name=?,email=?,emailVerified=CASE WHEN email=? THEN emailVerified ELSE 0 END,updatedAt=? WHERE id=? AND ${applied}`,
      )
      .bind(displayName, email, email, Date.now(), id, ...appliedArgs),
    audit(
      db,
      actor.id,
      'user.update',
      id,
      { changed, status, invite_resent: input.resendInviteLink === true },
      applied,
      appliedArgs,
    ),
  ];
  // 停止したら発行済みセッションも即座に失効させる。
  if (status !== 'active')
    statements.push(
      db.prepare(`DELETE FROM session WHERE userId=? AND ${applied}`).bind(id, ...appliedArgs),
    );
  // 宛先変更・停止の後に、旧宛先へ送った設定／再設定リンクを使わせない。
  if (email !== target.email || status === 'suspended')
    statements.push(revokeLinks(db, id, applied, appliedArgs));
  statements.push(
    db
      .prepare(
        `UPDATE user_profiles AS t SET phone=?,status=?,version=version+1
        WHERE t.id=? AND t.version=? AND t.status<>'deleted' AND ${manageable} RETURNING id`,
      )
      .bind(phone ? encryptPii(phone) : null, status, id, target.version, actor.id),
  );
  let results;
  try {
    results = await db.batch(statements);
  } catch (error) {
    if (String(error).includes('UNIQUE'))
      throw conflict('このメールアドレスは既に登録されています');
    throw error;
  }
  if (!results.at(-1)!.results.length) throw conflict();
  const mailDelivered = input.resendInviteLink
    ? (
        await sendSetupLink(
          db,
          { id, email, displayName, role: target.role, venueId: target.venue_id },
          true,
        )
      ).delivered
    : null;
  return { id, status, mailDelivered };
}

export async function deleteStaff(
  db: D1Database,
  actor: AppUser,
  id: string,
  successorPlannerId?: string,
) {
  if (id === actor.id) throw unprocessable('ログイン中のご自身のアカウントは削除できません');
  const target = await managedStaff(db, actor, id);
  if (target.status === 'deleted') return;
  const { assignedCaseCount } = await handoverOptions(db, target);
  const field = 'successorPlannerId';
  if (assignedCaseCount > 0) {
    if (!successorPlannerId)
      throw unprocessable('担当している案件があるため、引き継ぎ先の担当者が必要です', [
        { field, reason: '引き継ぎ先の担当者を選んでください' },
      ]);
    const usable = await db
      .prepare(
        "SELECT 1 FROM user_profiles WHERE id=? AND id<>? AND role IN ('planner','admin') AND status='active' AND venue_id=?",
      )
      .bind(successorPlannerId, id, target.venue_id)
      .first();
    if (!usable)
      throw unprocessable('引き継ぎ先に指定できない利用者です', [
        { field, reason: '同じ式場の利用中の担当者を選んでください' },
      ]);
  }
  const target_ = `EXISTS (SELECT 1 FROM user_profiles t WHERE t.id=? AND ${manageable})`;
  const successorOk = `EXISTS (SELECT 1 FROM user_profiles s WHERE s.id=? AND s.id<>? AND s.role IN ('planner','admin') AND s.status='active' AND s.venue_id=?)`;
  const deleted = "EXISTS (SELECT 1 FROM user_profiles WHERE id=? AND status='deleted')";
  const statements = [];
  if (successorPlannerId && assignedCaseCount > 0)
    statements.push(
      db
        .prepare(
          `UPDATE wedding_cases SET primary_planner_id=?,version=version+1,updated_at=CURRENT_TIMESTAMP
          WHERE primary_planner_id=? AND archived_at IS NULL AND ${target_} AND ${successorOk}`,
        )
        .bind(successorPlannerId, id, id, actor.id, successorPlannerId, id, target.venue_id),
    );
  // 担当案件が残っている間は削除しない（並行して案件が割り当てられた場合も含む）。
  const deleteIndex = statements.length;
  statements.push(
    db
      .prepare(
        `UPDATE user_profiles AS t SET status='deleted',version=version+1 WHERE t.id=? AND t.status<>'deleted' AND ${manageable}
        AND NOT EXISTS (SELECT 1 FROM wedding_cases WHERE primary_planner_id=t.id AND archived_at IS NULL) RETURNING id`,
      )
      .bind(id, actor.id),
    db.prepare(`DELETE FROM session WHERE userId=? AND ${deleted}`).bind(id, id),
    revokeLinks(db, id, deleted, [id]),
    audit(
      db,
      actor.id,
      'user.delete',
      id,
      { role: target.role, venue_id: target.venue_id, handed_over_cases: assignedCaseCount },
      deleted,
      [id],
    ),
  );
  const results = await db.batch(statements);
  if (!results[deleteIndex].results.length)
    throw conflict('担当している案件が増えたため削除できませんでした。画面を開き直してください');
  await purgeDeletedStaff(db, id);
}

/**
 * 削除した職員をデータベースからも消す。
 * 本人だけの記録（自分宛ての通知・既読の位置）を消してから、プロフィールと Auth ユーザーを物理削除する
 * （session・account は "user" の削除に連なって消える）。
 * 発言・確認・打ち合わせ記録など、ほかの人の記録がまだこの職員を指しているときは、外部キーで削除が止まる。
 * その場合は記録を壊さないよう行は残し、氏名・メールアドレス・電話番号・パスワードを消して誰か分からない形にする。
 * メールアドレスを空けるので、同じアドレスで登録し直せる。監査ログは消さない。
 */
async function purgeDeletedStaff(db: D1Database, id: string) {
  const isDeleted = "EXISTS (SELECT 1 FROM user_profiles WHERE id=? AND status='deleted')";
  try {
    await db.batch([
      db
        .prepare(`DELETE FROM notifications WHERE recipient_user_id=? AND ${isDeleted}`)
        .bind(id, id),
      db.prepare(`DELETE FROM case_message_reads WHERE user_id=? AND ${isDeleted}`).bind(id, id),
      db.prepare("DELETE FROM user_profiles WHERE id=? AND status='deleted'").bind(id),
      db
        .prepare(
          'DELETE FROM "user" WHERE id=? AND NOT EXISTS (SELECT 1 FROM user_profiles WHERE id=?)',
        )
        .bind(id, id),
    ]);
    return;
  } catch {
    // ほかの記録から参照されている。下で個人情報だけを消す
  }
  await db.batch([
    db
      .prepare(
        `UPDATE "user" SET name='削除された利用者',email=?,image=NULL,emailVerified=0,updatedAt=? WHERE id=? AND ${isDeleted}`,
      )
      .bind(`deleted-${id}@deleted.invalid`, Date.now(), id, id),
    db.prepare(`DELETE FROM account WHERE userId=? AND ${isDeleted}`).bind(id, id),
    db.prepare(`DELETE FROM session WHERE userId=? AND ${isDeleted}`).bind(id, id),
    db.prepare("UPDATE user_profiles SET phone=NULL WHERE id=? AND status='deleted'").bind(id),
  ]);
}

/** P03: パスワード再設定の対象は職員のみ。存否は応答で区別しない。 */
export async function passwordResettable(db: D1Database, email: string) {
  return !!(await db
    .prepare(
      `SELECT 1 FROM "user" u JOIN user_profiles p ON p.id=u.id WHERE u.email=?
      AND p.role IN ('planner','admin','system_admin') AND p.status IN ('active','invited')`,
    )
    .bind(normalizeEmail(email))
    .first());
}

/**
 * 再設定・初回設定の共通着地。初回設定なら利用開始にし、既存セッションは失効させる。
 * 設定したアカウントのメールアドレスを返す（直後のログイン画面に入れておくため。#783）
 */
export async function completePasswordSetup(
  db: D1Database,
  token: string,
  password: string,
): Promise<{ email: string }> {
  const auth = createD1Auth(db);
  const { internalAdapter } = await auth.$context;
  const verification = await internalAdapter.findVerificationValue(`${RESET_PREFIX}${token}`);
  if (!verification || verification.expiresAt < new Date()) throw linkExpired();
  const userId = verification.value;
  const profile = await db
    .prepare(
      'SELECT p.role,p.status,u.email FROM user_profiles p JOIN "user" u ON u.id=p.id WHERE p.id=?',
    )
    .bind(userId)
    .first<{ role: Role; status: UserStatus; email: string }>();
  if (!profile || profile.role === 'couple' || !['active', 'invited'].includes(profile.status))
    throw linkExpired();
  await auth.api.resetPassword({ body: { newPassword: password, token } }).catch(() => {
    throw linkExpired();
  });
  await db.batch([
    db
      .prepare(
        "UPDATE user_profiles SET status='active',version=version+1 WHERE id=? AND status='invited'",
      )
      .bind(userId),
    db.prepare('UPDATE "user" SET emailVerified=1 WHERE id=?').bind(userId),
    db
      .prepare(
        "INSERT INTO audit_logs(actor_id,action,target_type,target_id) VALUES (?,'password.change','user_profiles',?)",
      )
      .bind(userId, userId),
  ]);
  return { email: profile.email };
}
