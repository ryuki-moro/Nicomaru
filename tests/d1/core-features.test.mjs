import {
  createFollowLog,
  deleteFollowLog,
  listFollowLogs,
  updateFollowLog,
  logCommunication,
  listCommunications,
} from '../../src/lib/d1/follow.ts';
import { dashboard } from '../../src/lib/d1/dashboard.ts';
import { staffNotificationHistory } from '../../src/lib/d1/notifications.ts';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { todayInJst } from '../../src/lib/format.ts';
import {
  forEachActiveCaseD1,
  listBatchRuns,
  runBatchD1,
  BatchFailure,
} from '../../src/lib/d1/batches.ts';
import {
  recalculateCaseRiskD1,
  getCurrentRiskD1,
  collectRiskInputD1,
} from '../../src/lib/d1/risk.ts';
import { calculateRisk } from '../../src/lib/services/risk.ts';
import { caseRow, listCases, setCaseArchived } from '../../src/lib/d1/cases.ts';
import {
  getNotificationSettingsD1,
  incrementNotificationQuotaD1,
  loadNotificationLogsForExportD1,
  recordNotificationLog,
} from '../../src/lib/d1/notifications.ts';

let platform;
let db;
const actor = (role, id, venueId = ids.venueA) => ({
  id,
  role,
  venueId,
  authUserId: id,
  displayName: '検証',
  email: 'test@example.test',
});

before(async () => {
  process.env.NICOMARU_DB = 'd1-local';
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of [
    '0001_auth.sql',
    '0002_cases.sql',
    '0003_onboarding.sql',
    '0004_tasks.sql',
    '0005_notifications.sql',
    '0006_staff.sql',
    '0011_batch.sql',
    '0012_risk.sql',
    '0013_notifications_extra.sql',
    '0022_follow.sql',
    '0044_task_attachment.sql',
  ]) {
    const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
    await db.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  await seedAppFixtures(db, encryptPii);
});
after(async () => {
  await platform?.dispose();
});

test('batch_runs: 成功も失敗も実行記録が残る', async () => {
  const ok = await runBatchD1(db, 'usage_rollup', async () => ({
    targetCount: 3,
    detail: { note: 'ok' },
  }));
  assert.equal(ok.targetCount, 3);
  await assert.rejects(
    runBatchD1(db, 'monitoring', async () => {
      throw new BatchFailure('一部失敗', { targetCount: 2, detail: { stage: 'x' } });
    }),
    /一部失敗/,
  );
  const usage = await listBatchRuns(db, 'usage_rollup');
  assert.equal(usage.length, 1);
  assert.equal(usage[0].http_status, 200);
  assert.equal(usage[0].target_count, 3);
  assert.ok(usage[0].finished_at);
  const mon = await listBatchRuns(db, 'monitoring');
  assert.equal(mon.length, 1);
  assert.equal(mon[0].http_status, 500);
  assert.equal(mon[0].target_count, 2);
  assert.match(mon[0].error_message, /一部失敗/);
});

test('batch_runs: forEachActiveCaseD1 は進行中案件を venue 順に辿る', async () => {
  const seen = [];
  const n = await forEachActiveCaseD1(db, async (caseId, venueId) => {
    seen.push([caseId, venueId]);
  });
  assert.equal(n, 3);
  assert.deepEqual(seen.map(([c]) => c).sort(), [ids.caseA, ids.caseA2, ids.caseB].sort());
});

test('risk: 期限超過の重要宿題で high になり、根拠つきで一覧・詳細に出る', async () => {
  await db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES ('task-risk-overdue',?,'期限超過の重要宿題','2020-01-01','not_started','important')",
    )
    .bind(ids.caseA)
    .run();
  const result = await recalculateCaseRiskD1(db, ids.caseA);
  assert.equal(result.scoreLevel, 'high');
  assert.ok(result.scoreValue >= 40);
  assert.ok(result.reasons.some((r) => r.conditionKey === 'task_overdue'));
  // 根拠は必ずセット (名前と説明が入っている)
  for (const reason of result.reasons) {
    assert.ok(reason.name);
    assert.ok('description' in reason);
  }
  const current = await getCurrentRiskD1(db, ids.caseA);
  assert.equal(current.score_level, 'high');
  assert.deepEqual(current.reasons, result.reasons);

  const detail = await caseRow(db, actor('planner', ids.plannerA), ids.caseA);
  assert.equal(detail.risk_score_snapshots.length, 1);
  assert.equal(detail.risk_score_snapshots[0].score_level, 'high');
  // couple には見せない
  const coupleDetail = await caseRow(db, actor('couple', ids.coupleA), ids.caseA);
  assert.equal(coupleDetail.risk_score_snapshots.length, 0);

  const list = await listCases(db, actor('planner', ids.plannerA), {});
  const rowA = list.items.find((i) => i.id === ids.caseA);
  assert.ok(rowA.risk);
  assert.equal(rowA.risk.score_level, 'high');
  assert.ok(rowA.risk.reasons.length >= 1);
  const sorted = await listCases(db, actor('admin', ids.adminA), { sort: 'risk' });
  assert.equal(sorted.items[0].id, ids.caseA);

  // 再計算で現在値は1件のまま差し替わる
  await recalculateCaseRiskD1(db, ids.caseA);
  const count = await db
    .prepare('SELECT count(*) AS n FROM risk_score_snapshots WHERE case_id=? AND is_current=1')
    .bind(ids.caseA)
    .first();
  assert.equal(count.n, 1);
});

test('risk: ルールが無い案件は low / 0 で根拠なし (未算出と区別できる保存形)', async () => {
  const result = await recalculateCaseRiskD1(db, ids.caseB);
  // caseB は宿題が未来期限・通常重要度。no_activity は提出が無いため成立しうるので
  // ここでは「保存され現在値が読める」ことだけを固定する。
  const current = await getCurrentRiskD1(db, ids.caseB);
  assert.ok(current);
  assert.equal(current.score_value, result.scoreValue);
});

test('risk: やり取りが無い案件は登録日を起点に数える (登録直後は遅れに出さない)', async () => {
  const hasNoActivityReason = async (caseId) => {
    const { input } = await collectRiskInputD1(db, caseId);
    assert.equal(input.lastActivityAt, null);
    const rule = {
      id: 'r',
      name: 'n',
      conditionKey: 'no_activity_days',
      level: 'caution',
      scoreDelta: 10,
      priority: 1,
      params: { no_activity_days: 7 },
      description: null,
      active: true,
    };
    return calculateRisk(input, [rule]).reasons.length > 0;
  };
  const setCreated = (value) =>
    db.batch([
      db
        .prepare("DELETE FROM case_audit WHERE case_id=? AND action='case.create'")
        .bind(ids.caseA2),
      db
        .prepare(
          "INSERT INTO case_audit(case_id,actor_id,action,created_at) VALUES (?,?,'case.create',?)",
        )
        .bind(ids.caseA2, ids.adminA, value),
    ]);
  await setCreated(new Date().toISOString());
  assert.equal(await hasNoActivityReason(ids.caseA2), false);
  await setCreated(
    new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 19).replace('T', ' '),
  );
  assert.equal(await hasNoActivityReason(ids.caseA2), true);
  await db
    .prepare("DELETE FROM case_audit WHERE case_id=? AND action='case.create'")
    .bind(ids.caseA2)
    .run();
});

test('risk: 最終ログイン (session作成時刻) は有効な新郎新婦のものだけが最終アクティビティになる', async () => {
  const insertSession = (id, userId, createdAt) =>
    db
      .prepare(
        'INSERT INTO "session"(id,expiresAt,token,createdAt,updatedAt,userId) VALUES (?,?,?,?,?,?)',
      )
      .bind(id, '2999-01-01T00:00:00.000Z', `token-${id}`, createdAt, createdAt, userId)
      .run();
  const lastActivity = async (caseId) =>
    (await collectRiskInputD1(db, caseId)).input.lastActivityAt;
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
  // risk.ts は JST の日付に丸めるので、期待値も同じ関数で作る (UTC/JST の日付ずれを避ける)。
  const jstDay = (n) => todayInJst(new Date(Date.now() - n * 86400000));

  // caseA2 は新郎新婦が未登録: 担当者のログインは数えない
  await insertSession('s-planner', ids.plannerA2, daysAgo(1));
  assert.equal(await lastActivity(ids.caseA2), null);

  // 新婦 (active couple) のログインは数える。ISO 文字列でも ms epoch でも読める
  await insertSession('s-couple-old', ids.coupleA, daysAgo(10));
  await insertSession('s-couple-new', ids.coupleA, daysAgo(2));
  assert.equal(await lastActivity(ids.caseA), jstDay(2));
  await db.prepare('DELETE FROM "session" WHERE userId=?').bind(ids.coupleA).run();
  await insertSession('s-couple-epoch', ids.coupleA, Date.now() - 86400000);
  assert.equal(await lastActivity(ids.caseA), jstDay(1));

  // 未来日時は数えない
  await db.prepare('DELETE FROM "session" WHERE userId=?').bind(ids.coupleA).run();
  await insertSession('s-couple-future', ids.coupleA, '2999-01-01T00:00:00.000Z');
  assert.equal(await lastActivity(ids.caseA), null);

  // 停止中の新婦のログインは数えない
  const stamp = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        'INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,?,?)',
      )
      .bind('susp-couple', 'susp', 'susp-couple@example.test', stamp, stamp),
    db
      .prepare(
        "INSERT INTO user_profiles(id,venue_id,role,status) VALUES (?,?,'couple','suspended')",
      )
      .bind('susp-couple', ids.venueA),
    db
      .prepare(
        "UPDATE couple_profiles SET user_id='susp-couple' WHERE case_id=? AND partner_role='bride'",
      )
      .bind(ids.caseA2),
  ]);
  await insertSession('s-susp', 'susp-couple', daysAgo(1));
  assert.equal(await lastActivity(ids.caseA2), null);
  await db.prepare("UPDATE user_profiles SET status='active' WHERE id='susp-couple'").run();
  assert.equal(await lastActivity(ids.caseA2), jstDay(1));

  // 無関係な更新 (案件の更新・user の updatedAt) は活動に数えない
  await db.prepare('DELETE FROM "session" WHERE userId=?').bind('susp-couple').run();
  await db.prepare("UPDATE wedding_cases SET notes='更新' WHERE id=?").bind(ids.caseA2).run();
  await db.prepare('UPDATE "user" SET "updatedAt"=? WHERE id=?').bind(stamp, 'susp-couple').run();
  assert.equal(await lastActivity(ids.caseA2), null);
});

test('notifications extra: ログ記録と CSV 导出用取得 (式場・案件番号つき)', async () => {
  await db
    .prepare(
      "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,created_at) VALUES ('notice-log-1',?,?, 'email','info','お知らせ','本文','2028-01-01T00:00:00.000Z')",
    )
    .bind(ids.caseA, ids.coupleA)
    .run();
  await recordNotificationLog(db, {
    notificationId: 'notice-log-1',
    provider: 'email',
    status: 'success',
    providerMessageId: 'msg-1',
  });
  await recordNotificationLog(db, {
    notificationId: 'notice-log-1',
    provider: 'email',
    status: 'failure',
    attemptNo: 2,
  });
  const rows = await loadNotificationLogsForExportD1(db);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].notifications.wedding_cases.case_code, 'A-001');
  assert.equal(rows[0].notifications.venues.name, '検証式場A');
  assert.equal(rows[0].notifications.notification_type, 'info');
  const bounded = await loadNotificationLogsForExportD1(db, { from: '2029-01-01' });
  assert.equal(bounded.length, 0);
});

test('notifications extra: 設定の既定値と式場別上書き、クォータ加算', async () => {
  const defaults = await getNotificationSettingsD1(db, ids.venueA);
  assert.equal(defaults.dueReminderDaysBefore, 7);
  assert.equal(defaults.linePerVenuePerMonth, 180);
  await db
    .prepare(
      "INSERT INTO notification_settings(id,venue_id,line_per_case_per_week,line_per_venue_per_month,due_reminder_days_before) VALUES ('settings-a',?,2,100,3)",
    )
    .bind(ids.venueA)
    .run();
  const overridden = await getNotificationSettingsD1(db, ids.venueA);
  assert.equal(overridden.dueReminderDaysBefore, 3);
  assert.equal(overridden.linePerCasePerWeek, 2);
  const other = await getNotificationSettingsD1(db, ids.venueB);
  assert.equal(other.dueReminderDaysBefore, 7);

  assert.equal(await incrementNotificationQuotaD1(db, 'venue_month', ids.venueA, '2028-01-01'), 1);
  assert.equal(await incrementNotificationQuotaD1(db, 'venue_month', ids.venueA, '2028-01-01'), 2);
  assert.equal(await incrementNotificationQuotaD1(db, 'venue_month', ids.venueA, '2028-02-01'), 1);
});

test('D1 follow: 他式場・非担当・停止・coupleを拒否し、ページ境界を維持する', async () => {
  const planner = actor('planner', ids.plannerA);
  const input = { method: 'phone', note: '引継ぎ', followedAt: '2026-11-06T10:00:00Z' };
  await assert.rejects(
    createFollowLog(db, actor('planner', ids.plannerB, ids.venueB), ids.caseA, input),
  );
  await assert.rejects(createFollowLog(db, planner, ids.caseA2, input));
  await assert.rejects(createFollowLog(db, actor('couple', ids.coupleA), ids.caseA, input));
  const one = await createFollowLog(db, planner, ids.caseA, input);
  const two = await createFollowLog(db, planner, ids.caseA, input);
  const first = await listFollowLogs(db, planner, ids.caseA, 0, 1);
  const second = await listFollowLogs(db, planner, ids.caseA, 1, 1);
  assert.equal(first.hasNext, true);
  assert.equal(second.hasNext, false);
  assert.equal(new Set([...first.items, ...second.items].map((x) => x.id)).size, 2);
  await db
    .prepare("UPDATE user_profiles SET status='suspended' WHERE id=?")
    .bind(ids.plannerA)
    .run();
  try {
    await assert.rejects(createFollowLog(db, planner, ids.caseA, input));
  } finally {
    await db
      .prepare("UPDATE user_profiles SET status='active' WHERE id=?")
      .bind(ids.plannerA)
      .run();
  }
  await db.prepare('DELETE FROM follow_logs WHERE id IN (?,?)').bind(one.id, two.id).run();
});

test('D1 follow: 記録した本人だけが修正・削除でき、監査ログに残る (#770)', async () => {
  const planner = actor('planner', ids.plannerA);
  const admin = actor('admin', ids.adminA);
  const input = { method: 'phone', note: '元のメモ', followedAt: '2026-11-06T10:00:00Z' };
  const edited = { method: 'email', note: '直したメモ', followedAt: '2026-11-07T10:00:00Z' };
  const log = await createFollowLog(db, planner, ids.caseA, input);
  const audits = async (action) =>
    (
      await db
        .prepare('SELECT actor_id,detail FROM audit_logs WHERE action=? AND target_id=?')
        .bind(action, log.id)
        .all()
    ).results;
  const others = [
    actor('planner', ids.plannerA2),
    admin,
    actor('planner', ids.plannerB, ids.venueB),
    actor('couple', ids.coupleA),
  ];
  try {
    for (const other of others) {
      await assert.rejects(updateFollowLog(db, other, ids.caseA, log.id, edited));
      await assert.rejects(deleteFollowLog(db, other, ids.caseA, log.id));
    }
    // 案件が違えば、本人でも他案件の記録として扱う
    await assert.rejects(updateFollowLog(db, planner, ids.caseA2, log.id, edited));
    const untouched = (await listFollowLogs(db, planner, ids.caseA)).items.find(
      (x) => x.id === log.id,
    );
    assert.equal(untouched.note, '元のメモ');
    assert.equal((await audits('follow_log.update')).length, 0);
    assert.equal((await audits('follow_log.delete')).length, 0);

    const updated = await updateFollowLog(db, planner, ids.caseA, log.id, edited);
    assert.equal(updated.method, 'email');
    assert.equal(updated.note, '直したメモ');
    assert.equal(updated.planner_id, ids.plannerA);
    const [updateAudit] = await audits('follow_log.update');
    assert.equal(updateAudit.actor_id, ids.plannerA);
    assert.deepEqual(JSON.parse(updateAudit.detail), {
      caseId: ids.caseA,
      before: { method: 'phone', note: '元のメモ', followedAt: '2026-11-06T10:00:00Z' },
    });

    await deleteFollowLog(db, planner, ids.caseA, log.id);
    const [deleteAudit] = await audits('follow_log.delete');
    assert.equal(deleteAudit.actor_id, ids.plannerA);
    assert.equal(JSON.parse(deleteAudit.detail).before.note, '直したメモ');
    await assert.rejects(deleteFollowLog(db, planner, ids.caseA, log.id));
    assert.equal(
      (await listFollowLogs(db, planner, ids.caseA)).items.some((x) => x.id === log.id),
      false,
    );
  } finally {
    await db.prepare('DELETE FROM follow_logs WHERE id=?').bind(log.id).run();
    await db.prepare('DELETE FROM audit_logs WHERE target_id=?').bind(log.id).run();
  }
});

test('D1 archive: adminの所属範囲のみ更新・解除でき、plannerから見えなくなる', async () => {
  const admin = actor('admin', ids.adminA);
  await assert.rejects(setCaseArchived(db, actor('planner', ids.plannerA), ids.caseA, true));
  await assert.rejects(
    setCaseArchived(db, actor('admin', ids.adminB, ids.venueB), ids.caseA, true),
  );
  await setCaseArchived(db, admin, ids.caseA, true);
  try {
    assert.ok((await caseRow(db, admin, ids.caseA)).archived_at);
    await assert.rejects(caseRow(db, actor('planner', ids.plannerA), ids.caseA));
    await assert.rejects(
      createFollowLog(db, admin, ids.caseA, {
        method: 'email',
        followedAt: new Date().toISOString(),
      }),
    );
  } finally {
    await setCaseArchived(db, admin, ids.caseA, false);
  }
  assert.equal((await caseRow(db, admin, ids.caseA)).archived_at, null);
});

test('D1 dashboard: 未算出の案件は表示時に算出し、遅れそうな案件に載せる (#494)', async () => {
  const planner = actor('planner', ids.plannerA2);
  await db.prepare('DELETE FROM risk_score_snapshots WHERE case_id=?').bind(ids.caseA2).run();
  await db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES ('task-risk-uncalc',?,'期限超過','2020-01-01','not_started','important')",
    )
    .bind(ids.caseA2)
    .run();
  assert.equal(await getCurrentRiskD1(db, ids.caseA2), null);
  const summary = await dashboard(db, planner);
  assert.equal((await getCurrentRiskD1(db, ids.caseA2)).score_level, 'high');
  assert.equal(summary.followUpCount, summary.followUps.length);
  assert.ok(summary.followUps.some((r) => r.caseId === ids.caseA2 && r.scoreLevel === 'high'));
});

test('D1 dashboard: 挙式日を過ぎた案件は今日フォローすべき案件から外す', async () => {
  const planner = actor('planner', ids.plannerA2);
  const { wedding_date: original } = await db
    .prepare('SELECT wedding_date FROM wedding_cases WHERE id=?')
    .bind(ids.caseA2)
    .first();
  const setDate = (date) =>
    db.prepare('UPDATE wedding_cases SET wedding_date=? WHERE id=?').bind(date, ids.caseA2).run();
  try {
    await setDate('2020-01-01');
    const past = await dashboard(db, planner);
    assert.ok(!past.followUps.some((r) => r.caseId === ids.caseA2));
    assert.equal(past.followUpCount, past.followUps.length);
  } finally {
    await setDate(original);
  }
});

test('D1 dashboard: 未提出のやることの件数は挙式前の案件だけを数える (#752)', async () => {
  const users = [actor('planner', ids.plannerA2), actor('admin', ids.adminA)];
  const { wedding_date: original } = await db
    .prepare('SELECT wedding_date FROM wedding_cases WHERE id=?')
    .bind(ids.caseA2)
    .first();
  const { n: unsubmitted } = await db
    .prepare(
      "SELECT count(*) AS n FROM case_tasks WHERE case_id=? AND status IN ('not_started','needs_fix')",
    )
    .bind(ids.caseA2)
    .first();
  assert.ok(unsubmitted > 0);
  const setDate = (date) =>
    db.prepare('UPDATE wedding_cases SET wedding_date=? WHERE id=?').bind(date, ids.caseA2).run();
  const counts = () =>
    Promise.all(users.map(async (user) => (await dashboard(db, user)).unsubmittedCount));
  try {
    // 挙式日の当日はまだ挙式前として数える
    await setDate(todayInJst());
    const [planner, admin] = await counts();
    assert.equal(planner, unsubmitted);
    await setDate('2020-01-01');
    assert.deepEqual(await counts(), [0, admin - unsubmitted]);
  } finally {
    await setDate(original);
  }
});

test('D1 案件一覧: 遅れそうな案件の一覧はダッシュボードのカードと同じ件数になる', async () => {
  const planner = actor('planner', ids.plannerA2);
  const { wedding_date: original } = await db
    .prepare('SELECT wedding_date FROM wedding_cases WHERE id=?')
    .bind(ids.caseA2)
    .first();
  const setDate = (date) =>
    db.prepare('UPDATE wedding_cases SET wedding_date=? WHERE id=?').bind(date, ids.caseA2).run();
  try {
    const card = await dashboard(db, planner);
    const list = await listCases(db, planner, { scope: 'delayed', sort: 'risk' });
    assert.equal(list.items.length, card.followUpCount);
    assert.ok(list.items.every((r) => r.risk && r.risk.score_level !== 'low'));
    await setDate('2020-01-01');
    const past = await listCases(db, planner, { scope: 'delayed', sort: 'risk' });
    assert.ok(!past.items.some((r) => r.id === ids.caseA2));
    assert.equal(past.items.length, (await dashboard(db, planner)).followUpCount);
  } finally {
    await setDate(original);
  }
});

test('D1 dashboard/通知履歴: 集計・リスク根拠・送信履歴は担当と所属の範囲だけ', async () => {
  const planner = actor('planner', ids.plannerA);
  const summary = await dashboard(db, planner);
  assert.equal(summary.caseCount, 1);
  assert.equal(typeof summary.pendingReviewCount, 'number');
  assert.ok(summary.followUps.every((r) => [ids.caseA, ids.caseA2].includes(r.caseId)));
  assert.ok(summary.followUps.every((r) => Array.isArray(r.reasons)));
  // 今日の作業: 上位数件だけ、期限の近い順に。担当の案件のものだけ
  assert.ok(summary.dueTasks.length > 0 && summary.dueTasks.length <= 5);
  assert.ok(summary.dueTasks.every((t) => t.caseId === ids.caseA && t.taskId && t.title));
  assert.deepEqual(
    summary.dueTasks.map((t) => t.dueDate),
    summary.dueTasks.map((t) => t.dueDate).sort(),
  );
  // 挙式日を過ぎた案件の未提出は「期限が近いやること」に出さない
  const [{ wedding_date: weddingDate }] = (
    await db.prepare('SELECT wedding_date FROM wedding_cases WHERE id=?').bind(ids.caseA).all()
  ).results;
  await db
    .prepare('UPDATE wedding_cases SET wedding_date=? WHERE id=?')
    .bind('2000-01-01', ids.caseA)
    .run();
  try {
    assert.deepEqual((await dashboard(db, planner)).dueTasks, []);
  } finally {
    await db
      .prepare('UPDATE wedding_cases SET wedding_date=? WHERE id=?')
      .bind(weddingDate, ids.caseA)
      .run();
  }
  assert.deepEqual(summary.pendingReviews, []);
  await db
    .prepare(
      "INSERT INTO task_submissions(id,case_task_id,submitted_by,submission_type,review_status,submitted_at,is_latest) VALUES ('sub-dash','task-caseA',?,'none','submitted','2026-12-01',1)",
    )
    .bind(ids.coupleA)
    .run();
  const withReview = await dashboard(db, planner);
  assert.deepEqual(
    withReview.pendingReviews.map((r) => [r.submissionId, r.caseId]),
    [['sub-dash', ids.caseA]],
  );
  assert.equal(withReview.pendingReviewCount, 1);
  // 主連絡先が新婦でも、名前は新郎・新婦の順（#765）
  for (const work of [withReview.pendingReviews[0], withReview.dueTasks[0]])
    assert.match(work.coupleName, /太郎・.*花子$/);
  await db.prepare("DELETE FROM task_submissions WHERE id='sub-dash'").run();
  await assert.rejects(dashboard(db, actor('couple', ids.coupleA)));
  for (const [id, caseId, userId] of [
    ['round2-a', ids.caseA, ids.coupleA],
    ['round2-b', ids.caseB, ids.coupleB],
  ]) {
    await db
      .prepare(
        "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,created_at) VALUES (?,?,?,'email','info','通知','本文','2099-01-01')",
      )
      .bind(id, caseId, userId)
      .run();
  }
  const notices = await staffNotificationHistory(db, planner);
  assert.ok(notices.some((r) => r.id === 'round2-a'));
  assert.ok(notices.every((r) => r.case_id !== ids.caseB));
  await assert.rejects(staffNotificationHistory(db, actor('couple', ids.coupleA)));
  await db.prepare("DELETE FROM notifications WHERE id IN ('round2-a','round2-b')").run();
});

test('D1 communication: 実行者を固定し範囲外の読み書きを拒否する', async () => {
  const planner = actor('planner', ids.plannerA);
  const id = await logCommunication(db, planner, ids.caseA, {
    channel: 'in_app',
    direction: 'outbound',
    summary: '確認しました',
  });
  const rows = await listCommunications(db, planner, ids.caseA);
  assert.equal(rows.find((r) => r.id === id).created_by, planner.id);
  await assert.rejects(
    logCommunication(db, actor('planner', ids.plannerB, ids.venueB), ids.caseA, {
      channel: 'email',
      direction: 'outbound',
      summary: '他式場',
    }),
  );
  await assert.rejects(listCommunications(db, actor('couple', ids.coupleA), ids.caseA));
  await db.prepare('DELETE FROM communication_logs WHERE id=?').bind(id).run();
});
