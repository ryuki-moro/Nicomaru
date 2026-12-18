import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encryptPii } from '../../src/lib/crypto.ts';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import {
  caseRow,
  hasArchivedCase,
  listCases,
  patchCase,
  postWeddingCaseCount,
} from '../../src/lib/d1/cases.ts';
import { readMailbox } from '../../src/lib/d1/mailbox.ts';
import {
  createNotification,
  listNotifications,
  markNotificationsRead,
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
    '0012_risk.sql',
    '0022_follow.sql',
    '0005_notifications.sql',
    '0030_notification_delivery.sql',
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

test('通知は本人と担当者だけが閲覧でき、既読化は本人だけが行える', async () => {
  await db
    .prepare(
      "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,created_at) VALUES ('notice-test',?,?, 'email','info','お知らせ','本文','2028-01-01')",
    )
    .bind(ids.caseA, ids.coupleA)
    .run();
  assert.equal((await listNotifications(db, actor('couple', ids.coupleA), 0)).length, 1);
  assert.equal((await listNotifications(db, actor('planner', ids.plannerA), 0)).length, 1);
  assert.equal((await listNotifications(db, actor('planner', ids.plannerA2), 0)).length, 0);
  assert.equal(
    (await listNotifications(db, actor('couple', ids.coupleB, ids.venueB), 0)).length,
    0,
  );
  await markNotificationsRead(db, actor('planner', ids.plannerA), ['notice-test']);
  assert.equal(
    (await db.prepare("SELECT read_at FROM notifications WHERE id='notice-test'").first()).read_at,
    null,
  );
  await markNotificationsRead(db, actor('couple', ids.coupleA), ['notice-test']);
  assert.ok(
    (await db.prepare("SELECT read_at FROM notifications WHERE id='notice-test'").first()).read_at,
  );
});

test('system_admin は受信者に入っていても案件の通知を読めず、既読にもできない', async () => {
  await db
    .prepare(
      "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,created_at) VALUES ('notice-system',?,?, 'in_app','info','お知らせ','本文','2028-01-02')",
    )
    .bind(ids.caseA, ids.system)
    .run();
  const system = actor('system_admin', ids.system, null);
  assert.equal((await listNotifications(db, system, 0)).length, 0);
  await markNotificationsRead(db, system, ['notice-system']);
  assert.equal(
    (await db.prepare("SELECT read_at FROM notifications WHERE id='notice-system'").first())
      .read_at,
    null,
  );
  await db.prepare("DELETE FROM notifications WHERE id='notice-system'").run();
});

test('担当者がアプリ内通知を作成でき、担当外と別案件の宿題を拒否する', async () => {
  const input = {
    caseId: ids.caseA,
    recipientUserId: ids.coupleA,
    channel: 'in_app',
    notificationType: 'info',
    message: 'ご確認ください',
  };
  await assert.rejects(createNotification(db, actor('planner', ids.plannerA2), input));
  await assert.rejects(
    createNotification(db, actor('planner', ids.plannerA), {
      ...input,
      taskId: '10000000-0000-4000-8000-000000000999',
    }),
  );
  const created = await createNotification(db, actor('planner', ids.plannerA), input);
  assert.equal(created.delivered, true);
  assert.ok(
    (await listNotifications(db, actor('couple', ids.coupleA), 0)).some(
      (n) => n.id === created.notificationId,
    ),
  );
  const email = await createNotification(db, actor('planner', ids.plannerA), {
    ...input,
    channel: 'email',
  });
  assert.equal(email.delivered, false);
  assert.equal(
    (
      await db
        .prepare('SELECT status FROM notifications WHERE id=?')
        .bind(email.notificationId)
        .first()
    ).status,
    'pending',
  );
  const mail = (await readMailbox(db)).find((item) => item.kind === 'notification');
  assert.equal(mail.email, 'couplea@example.test');
  assert.match(mail.text, /ご確認ください/);
});

test('受信箱への保存が失敗した場合は通知も保存しない', async () => {
  const before = await db.prepare('SELECT count(*) AS n FROM notifications').first();
  await db
    .prepare(
      "CREATE TRIGGER mailbox_fail BEFORE INSERT ON local_mailbox BEGIN SELECT RAISE(ABORT,'failure'); END",
    )
    .run();
  try {
    await assert.rejects(
      createNotification(db, actor('planner', ids.plannerA), {
        caseId: ids.caseA,
        recipientUserId: ids.coupleA,
        channel: 'email',
        notificationType: 'info',
        message: 'ご確認ください',
      }),
    );
    assert.equal((await db.prepare('SELECT count(*) AS n FROM notifications').first()).n, before.n);
  } finally {
    await db.prepare('DROP TRIGGER mailbox_fail').run();
  }
});

test('挙式日を過ぎた案件を式後として数え、式後の一覧に出す', async () => {
  const admin = actor('admin', ids.adminA);
  assert.equal(await postWeddingCaseCount(db, admin), 0);
  await db
    .prepare('UPDATE wedding_cases SET wedding_date=? WHERE id=?')
    .bind('2020-01-01', ids.caseA)
    .run();
  try {
    assert.equal(await postWeddingCaseCount(db, admin), 1);
    assert.deepEqual(
      (await listCases(db, admin, { scope: 'after' })).items.map((i) => i.id),
      [ids.caseA],
    );
    assert.equal((await listCases(db, admin, { scope: 'active' })).items.length, 2);
    await db
      .prepare('UPDATE wedding_cases SET archived_at=? WHERE id=?')
      .bind('2026-12-01T00:00:00.000Z', ids.caseA)
      .run();
    assert.equal(await postWeddingCaseCount(db, admin), 0);
  } finally {
    await db
      .prepare('UPDATE wedding_cases SET wedding_date=?,archived_at=NULL WHERE id=?')
      .bind('2027-06-20', ids.caseA)
      .run();
  }
});

test('挙式日を過ぎた案件には遅れの度合いを付けず、遅れそうな順でも先頭に来ない', async () => {
  const admin = actor('admin', ids.adminA);
  const snapshot = (id, caseId, level, value) =>
    db
      .prepare(
        'INSERT INTO risk_score_snapshots (id,case_id,score_value,score_level,calculated_at) VALUES (?,?,?,?,?)',
      )
      .bind(id, caseId, value, level, '2026-12-01T00:00:00.000Z')
      .run();
  await snapshot('snap-729-a', ids.caseA, 'high', 90);
  await snapshot('snap-729-a2', ids.caseA2, 'caution', 40);
  await db
    .prepare('UPDATE wedding_cases SET wedding_date=? WHERE id=?')
    .bind('2020-01-01', ids.caseA)
    .run();
  try {
    for (const scope of ['active', 'after']) {
      const { items } = await listCases(db, admin, { scope, sort: 'risk' });
      assert.equal(items.find((i) => i.id === ids.caseA)?.risk ?? null, null, scope);
    }
    const sorted = (await listCases(db, admin, { scope: 'active', sort: 'risk' })).items;
    assert.deepEqual(
      sorted.map((i) => i.id),
      [ids.caseA2, ids.caseA],
    );
    assert.equal(sorted[0].risk.score_level, 'caution');
  } finally {
    await db.prepare("DELETE FROM risk_score_snapshots WHERE id LIKE 'snap-729-%'").run();
    await db
      .prepare('UPDATE wedding_cases SET wedding_date=? WHERE id=?')
      .bind('2027-06-20', ids.caseA)
      .run();
  }
});

test('担当者が停止・削除済みの進行中の案件だけを絞り込み、担当者名を返す', async () => {
  const admin = actor('admin', ids.adminA);
  assert.deepEqual((await listCases(db, admin, { scope: 'orphan' })).items, []);
  await db
    .prepare("UPDATE user_profiles SET status='suspended' WHERE id=?")
    .bind(ids.plannerA2)
    .run();
  try {
    const { items } = await listCases(db, admin, { scope: 'orphan' });
    assert.deepEqual(
      items.map((i) => i.id),
      [ids.caseA2],
    );
    assert.equal(typeof items[0].plannerName, 'string');
    assert.equal((await listCases(db, admin, { scope: 'active' })).items.length, 2);
  } finally {
    await db
      .prepare("UPDATE user_profiles SET status='active' WHERE id=?")
      .bind(ids.plannerA2)
      .run();
  }
});

test('4ロールの参照範囲と他式場・同僚担当の拒否', async () => {
  // system_admin は式場と職員の管理が役目で、案件の中身は一件も見えない
  assert.equal((await listCases(db, actor('system_admin', ids.system, null))).items.length, 0);
  assert.equal((await listCases(db, actor('admin', ids.adminA))).items.length, 2);
  assert.equal((await listCases(db, actor('planner', ids.plannerA))).items.length, 1);
  assert.equal((await listCases(db, actor('couple', ids.coupleA))).items.length, 1);
  for (const user of [
    actor('system_admin', ids.system, null),
    actor('admin', ids.adminA),
    actor('planner', ids.plannerA),
    actor('couple', ids.coupleA),
  ]) {
    await assert.rejects(caseRow(db, user, ids.caseB), { code: 'NOT_FOUND' });
  }
  await assert.rejects(caseRow(db, actor('planner', ids.plannerA), ids.caseA2), {
    code: 'NOT_FOUND',
  });
  await assert.rejects(caseRow(db, actor('couple', ids.coupleA), ids.caseA2), {
    code: 'NOT_FOUND',
  });
});
test('coupleの更新、plannerの担当変更、他式場の更新を拒否して元データを維持', async () => {
  await assert.rejects(patchCase(db, actor('couple', ids.coupleA), ids.caseA, { guestCount: 99 }), {
    code: 'FORBIDDEN',
  });
  await assert.rejects(
    patchCase(db, actor('planner', ids.plannerA), ids.caseA, { primaryPlannerId: ids.plannerA2 }),
    { code: 'FORBIDDEN' },
  );
  await assert.rejects(patchCase(db, actor('admin', ids.adminA), ids.caseB, { guestCount: 99 }), {
    code: 'NOT_FOUND',
  });
  const stored = await db
    .prepare('SELECT guest_count FROM wedding_cases WHERE id=?')
    .bind(ids.caseB)
    .first();
  assert.equal(stored.guest_count, 50);
});
test('本体編集項目を更新し、日程のプレビューは未確定の間書き込まない', async () => {
  const user = actor('planner', ids.plannerA);
  const preview = await patchCase(db, user, ids.caseA, { weddingDate: '2027-06-21' });
  assert.equal(preview.applied, false);
  assert.equal((await caseRow(db, user, ids.caseA)).wedding_date, '2027-06-20');
  const result = await patchCase(db, user, ids.caseA, {
    weddingDate: '2027-06-21',
    guestCount: 80,
    groomName: '更新 太郎',
    confirmed: true,
  });
  assert.equal(result.applied, true);
  const row = await caseRow(db, user, ids.caseA);
  assert.equal(row.guest_count, 80);
  assert.equal(row.wedding_date, '2027-06-21');
  assert.equal(row.couple_profiles.find((p) => p.partner_role === 'groom')?.full_name, '更新 太郎');
  assert.equal(row.case_tasks[0].due_date, '2027-05-22');
});
test('管理者でも他式場のプラン・担当を指定できず、一括更新を部分適用しない', async () => {
  const user = actor('admin', ids.adminA);
  await assert.rejects(
    patchCase(db, user, ids.caseA, { primaryPlannerId: ids.plannerB, guestCount: 999 }),
    { code: 'VALIDATION_ERROR' },
  );
  await assert.rejects(patchCase(db, user, ids.caseA, { planTypeId: ids.planB, guestCount: 999 }), {
    code: 'VALIDATION_ERROR',
  });
  assert.equal((await caseRow(db, user, ids.caseA)).guest_count, 80);
});

test('氏名・メールを暗号化し、一覧では復号して検索できる', async () => {
  const user = actor('admin', ids.adminA);
  await db
    .prepare("UPDATE couple_profiles SET email=? WHERE case_id=? AND partner_role='groom'")
    .bind(encryptPii('groom@example.test'), ids.caseA)
    .run();
  await patchCase(db, user, ids.caseA, { contactEmail: 'updated@example.test' });
  const stored = await db
    .prepare("SELECT full_name,email FROM couple_profiles WHERE case_id=? AND partner_role='bride'")
    .bind(ids.caseA)
    .first();
  assert.match(stored.full_name, /^v1:/);
  assert.match(stored.email, /^v1:/);
  assert.equal((await listCases(db, user, { keyword: '更新 太郎' })).items.length, 1);
  // 空白の有無・全角空白・姓名の順が違っても見つかる (#498)
  for (const keyword of ['更新太郎', '更新　太郎', '太郎 更新', '太郎更新']) {
    assert.equal((await listCases(db, user, { keyword })).items.length, 1, keyword);
  }
  assert.equal((await listCases(db, user, { keyword: '存在しない 太郎' })).items.length, 0);
  assert.equal(
    (await caseRow(db, user, ids.caseA)).couple_profiles.find((p) => p.is_primary_contact).email,
    'updated@example.test',
  );
  assert.equal(
    (await caseRow(db, user, ids.caseA)).couple_profiles.find((p) => p.partner_role === 'groom')
      .email,
    'groom@example.test',
  );
});

test('adminはアーカイブ・復元でき、system_adminは案件を更新できない', async () => {
  const admin = actor('admin', ids.adminA);
  await patchCase(db, admin, ids.caseA2, { archived: true });
  await assert.rejects(caseRow(db, actor('planner', ids.plannerA2), ids.caseA2), {
    code: 'NOT_FOUND',
  });
  assert.equal((await listCases(db, admin, { scope: 'archived' })).items.length, 1);
  await patchCase(db, admin, ids.caseA2, { archived: false });
  const system = actor('system_admin', ids.system, null);
  for (const input of [{ guestCount: 65 }, { archived: true }]) {
    await assert.rejects(patchCase(db, system, ids.caseB, input), { code: 'NOT_FOUND' });
  }
  const stored = await db
    .prepare('SELECT guest_count,archived_at FROM wedding_cases WHERE id=?')
    .bind(ids.caseB)
    .first();
  assert.deepEqual({ ...stored }, { guest_count: 50, archived_at: null });
});

test('同式場のプラン変更も差分確認後に適用し、宿題の追加・waivedを維持', async () => {
  const plan = '10000000-0000-4000-8000-000000000099';
  const template = {
    taskTemplateId: 'new-template',
    title: '新プランの宿題',
    description: null,
    submissionFormat: 'text',
    allowedFileTypes: [],
    options: {},
    importance: 'normal',
    dueOffsetDays: 10,
    dueOffsetDaysOverride: null,
    isRequired: true,
    displayOrder: 0,
  };
  await db
    .prepare('INSERT INTO plan_types(id,venue_id,name,templates_json) VALUES (?,?,?,?)')
    .bind(plan, ids.venueA, '変更プラン', JSON.stringify([template]))
    .run();
  const user = actor('admin', ids.adminA);
  const preview = await patchCase(db, user, ids.caseA2, { planTypeId: plan });
  assert.equal(preview.preview.added.length, 1);
  assert.equal(preview.preview.waived.length, 1);
  await patchCase(db, user, ids.caseA2, { planTypeId: plan, confirmed: true });
  const row = await caseRow(db, user, ids.caseA2);
  assert.equal(row.case_tasks.filter((t) => t.status === 'waived').length, 1);
  assert.equal(row.case_tasks.filter((t) => t.task_template_id === 'new-template').length, 1);
});

test('案件更新途中のDB例外ではプロフィール・監査もロールバックする', async () => {
  const user = actor('admin', ids.adminA);
  const before = await caseRow(db, user, ids.caseA);
  const audits = await db.prepare('SELECT count(*) AS n FROM case_audit').first();
  await db
    .prepare(
      "CREATE TRIGGER fail_case_update BEFORE UPDATE ON wedding_cases BEGIN SELECT RAISE(ABORT,'test rollback'); END",
    )
    .run();
  try {
    await assert.rejects(
      patchCase(db, user, ids.caseA, { groomName: '書き込まれてはいけない', guestCount: 100 }),
    );
  } finally {
    await db.prepare('DROP TRIGGER fail_case_update').run();
  }
  assert.deepEqual((await caseRow(db, user, ids.caseA)).couple_profiles, before.couple_profiles);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM case_audit').first()).n, audits.n);
});

test('読取後の競合・アカウント停止では、古い権限で部分書込しない', async () => {
  const user = actor('admin', ids.adminA);
  const before = await caseRow(db, user, ids.caseA);
  const racing = {
    prepare: db.prepare.bind(db),
    batch: async (statements) => {
      await db
        .prepare('UPDATE wedding_cases SET version=version+1 WHERE id=?')
        .bind(ids.caseA)
        .run();
      return db.batch(statements);
    },
  };
  await assert.rejects(patchCase(racing, user, ids.caseA, { groomName: '競合後の上書き' }), {
    code: 'CONFLICT',
  });
  assert.deepEqual((await caseRow(db, user, ids.caseA)).couple_profiles, before.couple_profiles);
  await db.prepare("UPDATE user_profiles SET status='suspended' WHERE id=?").bind(user.id).run();
  try {
    assert.equal((await listCases(db, user)).items.length, 0);
    await assert.rejects(caseRow(db, user, ids.caseA), { code: 'NOT_FOUND' });
    await assert.rejects(patchCase(db, user, ids.caseA, { guestCount: 999 }), {
      code: 'NOT_FOUND',
    });
  } finally {
    await db.prepare("UPDATE user_profiles SET status='active' WHERE id=?").bind(user.id).run();
  }
});

test('担当変更の検証後に所属が変わっても別式場の担当を割り当てない', async () => {
  const user = actor('admin', ids.adminA);
  const before = await caseRow(db, user, ids.caseA);
  const racing = {
    prepare: db.prepare.bind(db),
    batch: async (statements) => {
      await db
        .prepare('UPDATE user_profiles SET venue_id=? WHERE id=?')
        .bind(ids.venueB, ids.plannerA2)
        .run();
      return db.batch(statements);
    },
  };
  try {
    await assert.rejects(
      patchCase(racing, user, ids.caseA, {
        primaryPlannerId: ids.plannerA2,
        groomName: '部分変更禁止',
      }),
      { code: 'CONFLICT' },
    );
    const row = await caseRow(db, user, ids.caseA);
    assert.equal(row.primary_planner_id, before.primary_planner_id);
    assert.deepEqual(row.couple_profiles, before.couple_profiles);
  } finally {
    await db
      .prepare('UPDATE user_profiles SET venue_id=? WHERE id=?')
      .bind(ids.venueA, ids.plannerA2)
      .run();
  }
});

test('新郎新婦はアーカイブ済みの紐づきがあるときだけ hasArchivedCase が true になる', async () => {
  const admin = actor('admin', ids.adminA);
  const couple = actor('couple', ids.coupleA);
  assert.equal(await hasArchivedCase(db, couple), false);
  await patchCase(db, admin, ids.caseA, { archived: true });
  assert.equal((await listCases(db, couple)).items.length, 0);
  assert.equal(await hasArchivedCase(db, couple), true);
  assert.equal(await hasArchivedCase(db, actor('couple', ids.coupleB, ids.venueB)), false);
  await patchCase(db, admin, ids.caseA, { archived: false });
  assert.equal(await hasArchivedCase(db, couple), false);
});
