import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import {
  MAX_DELIVERY_ATTEMPTS,
  dispatchNotificationsD1,
} from '../../src/lib/d1/notifications-dispatch.ts';
import { createNotification } from '../../src/lib/d1/notifications.ts';

// 本番D1（NICOMARU_DB=d1）の送信経路（Resend）を、fetch の差し替えで検証する。
let platform, db;
let mails = [];
let status = 200;
let beforeReply = null;
const realFetch = globalThis.fetch;
const planner = {
  id: ids.plannerA,
  role: 'planner',
  venueId: ids.venueA,
  authUserId: ids.plannerA,
  displayName: '検証',
  email: 'staff@example.test',
};

const runSql = async (file) => {
  const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
  await db.batch(
    sql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => db.prepare(s)),
  );
};
const addTask = (id, dueDate = '2020-01-01') =>
  db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES (?, ?, ?, ?, 'not_started', 'normal')",
    )
    .bind(id, ids.caseA, `宿題 ${id}`, dueDate)
    .run();
const notifications = async () =>
  (await db.prepare('SELECT * FROM notifications ORDER BY created_at,id').all()).results;

before(async () => {
  Object.assign(process.env, {
    NICOMARU_DB: 'd1',
    APP_BASE_URL: 'https://nicomaru.example.test',
    RESEND_API_KEY: 're_test',
    RESEND_FROM: 'noreply@example.test',
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    PII_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PII_HMAC_KEY: randomBytes(32).toString('base64'),
  });
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.resend.com/')) return realFetch(url, init);
    mails.push({ body: JSON.parse(init.body), headers: init.headers });
    await beforeReply?.();
    if (status !== 200) return new Response('error', { status });
    return Response.json({ id: `msg_${mails.length}` });
  };
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of (await readdir('cloudflare/migrations')).sort()) await runSql(file);
  await seedAppFixtures(db, encryptPii);
});
afterEach(async () => {
  mails = [];
  status = 200;
  beforeReply = null;
  await db.prepare('DELETE FROM notification_logs').run();
  await db.prepare('DELETE FROM notifications').run();
  await db.prepare("DELETE FROM case_tasks WHERE id LIKE 'nd-%'").run();
});
after(async () => {
  globalThis.fetch = realFetch;
  await platform?.dispose();
});

test('0030: 本番に行がある状態（0029まで適用済み）へ適用できる', async () => {
  const handle = await getPlatformProxy({
    configPath: 'cloudflare/wrangler.jsonc',
    persist: false,
  });
  try {
    const old = handle.env.DB;
    const apply = async (file) => {
      const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
      await old.batch(
        sql
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => old.prepare(s)),
      );
    };
    for (const file of (await readdir('cloudflare/migrations')).sort())
      if (file < '0030') await apply(file);
    await seedAppFixtures(old, encryptPii);
    await old
      .prepare(
        "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,status,created_at) VALUES ('old-1',?,?,'email','overdue','t','b','failed',?)",
      )
      .bind(ids.caseA, ids.coupleA, new Date().toISOString())
      .run();
    await apply('0030_notification_delivery.sql');
    const row = await old
      .prepare('SELECT status,task_id,event_on,attempt_count FROM notifications WHERE id=?')
      .bind('old-1')
      .first();
    assert.deepEqual(
      { ...row },
      { status: 'failed', task_id: null, event_on: null, attempt_count: 0 },
    );
  } finally {
    await handle.dispose();
  }
});

test('日次生成: 期限切れ通知は新郎新婦宛てのメールとして作られ、メールで届く', async () => {
  await addTask('nd-ch');
  // フィクスチャの他の宿題は実行日によって通知対象になるため、この宿題の通知だけを見る
  const mine = async () =>
    (await notifications()).filter(
      (n) => n.notification_type === 'overdue' && n.task_id === 'nd-ch',
    );
  // 送信直前（finish で channel が書き換わる前）に、作られた時点のチャネルを読む
  let createdChannels = null;
  beforeReply = async () => {
    const rows = await mine();
    if (rows.length) createdChannels ??= rows.map((n) => n.channel);
  };
  await dispatchNotificationsD1(db);
  const overdue = await mine();
  assert.ok(overdue.length > 0);
  assert.deepEqual(
    createdChannels,
    overdue.map(() => 'email'),
  );
  const couples = (
    await db
      .prepare('SELECT user_id FROM couple_profiles WHERE case_id=? AND user_id IS NOT NULL')
      .bind(ids.caseA)
      .all()
  ).results.map((r) => r.user_id);
  assert.deepEqual(overdue.map((n) => n.recipient_user_id).sort(), [...couples].sort());
  assert.ok(overdue.every((n) => n.channel === 'email' && n.status === 'sent'));
});

test('日次生成: 同じ宿題・宛先・種別・日は一意制約で1通。再実行・同時実行でも増えない', async () => {
  await addTask('nd-a');
  await addTask('nd-b');
  const [first, second] = await Promise.all([
    dispatchNotificationsD1(db),
    dispatchNotificationsD1(db),
  ]);
  const overdue = (await notifications()).filter((n) => n.notification_type === 'overdue');
  const keys = overdue.map((n) => `${n.task_id}`);
  // 宿題ごとに1通（2件の宿題 × その案件の宛先）で、重複しない
  assert.equal(
    new Set(keys.map((k, i) => `${k}:${overdue[i].recipient_user_id}`)).size,
    overdue.length,
  );
  assert.ok(overdue.some((n) => n.task_id === 'nd-a'));
  assert.ok(overdue.some((n) => n.task_id === 'nd-b'));
  assert.equal(first.created + second.created, overdue.length);
  const third = await dispatchNotificationsD1(db);
  assert.equal(third.created, 0);
  await assert.rejects(
    db
      .prepare(
        "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,status,created_at,task_id,event_on) VALUES ('dup',?,?,'email','overdue','t','b','queued',?,'nd-a',?)",
      )
      .bind(ids.caseA, overdue[0].recipient_user_id, new Date().toISOString(), overdue[0].event_on)
      .run(),
  );
});

test('期限切れ通知は作成時点からメール宛てで、宿題ごとにカップル全員へ作られる', async () => {
  await db
    .prepare(
      'CREATE TABLE notification_channel_insert_audit (notification_id TEXT, recipient_user_id TEXT, channel TEXT, task_id TEXT)',
    )
    .run();
  await db
    .prepare(
      `CREATE TRIGGER audit_overdue_notification_channel AFTER INSERT ON notifications
       WHEN NEW.notification_type='overdue' AND NEW.task_id IS NOT NULL
       BEGIN
         INSERT INTO notification_channel_insert_audit(notification_id,recipient_user_id,channel,task_id)
         VALUES (NEW.id,NEW.recipient_user_id,NEW.channel,NEW.task_id);
       END`,
    )
    .run();
  try {
    await addTask('nd-created-email');
    await dispatchNotificationsD1(db);

    const created = (
      await db
        .prepare(
          'SELECT recipient_user_id,channel FROM notification_channel_insert_audit WHERE task_id=?',
        )
        .bind('nd-created-email')
        .all()
    ).results;
    const expectedRecipients = (
      await db
        .prepare('SELECT user_id FROM couple_profiles WHERE case_id=? AND user_id IS NOT NULL')
        .bind(ids.caseA)
        .all()
    ).results.map((row) => row.user_id);

    assert.ok(created.length > 0);
    assert.ok(created.every((row) => row.channel === 'email'));
    assert.deepEqual(
      created.map((row) => row.recipient_user_id).sort(),
      [...expectedRecipients].sort(),
    );
  } finally {
    await db.prepare('DROP TRIGGER audit_overdue_notification_channel').run();
    await db.prepare('DROP TABLE notification_channel_insert_audit').run();
  }
});

test('送信権: 同時に2回実行しても、同じ通知を二重に送らない', async () => {
  await addTask('nd-a');
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  beforeReply = () => gate;
  const runs = Promise.all([dispatchNotificationsD1(db), dispatchNotificationsD1(db)]);
  // 先に送信中になったほうが応答を待つ間、もう一方は同じ行に触れない
  await new Promise((resolve) => setTimeout(resolve, 300));
  release();
  const results = await runs;
  const sent = (await notifications()).filter((n) => n.channel === 'email' && n.status === 'sent');
  assert.ok(sent.length >= 1);
  assert.equal(mails.length, sent.length);
  assert.ok(sent.every((n) => n.attempt_count === 1 && n.claim_token === null));
  assert.equal(results[0].sent + results[1].sent >= sent.length, true);
});

test('Resend には通知ごとの Idempotency-Key を付けて送る', async () => {
  await addTask('nd-a');
  await dispatchNotificationsD1(db);
  assert.ok(mails.length >= 1);
  const row = (await notifications()).find((n) => n.channel === 'email');
  const header = new Headers(mails[0].headers).get('idempotency-key');
  assert.match(header, /^notification:/);
  assert.equal(header, `notification:${row.id}`);
});

test('失敗は間隔を空けて再試行し、成功したら止まる。送信ログに試行回数が残る', async () => {
  await addTask('nd-a');
  status = 500;
  const first = await dispatchNotificationsD1(db);
  assert.ok(first.failed >= 1);
  const [failedRow] = (await notifications()).filter((n) => n.channel === 'email');
  assert.equal(failedRow.status, 'failed');
  assert.equal(failedRow.attempt_count, 1);
  assert.ok(failedRow.next_attempt_at > new Date().toISOString());
  assert.equal(failedRow.claim_token, null);
  const before = mails.length;
  status = 200;
  // 再試行の時刻前は送らない
  await dispatchNotificationsD1(db);
  assert.equal(mails.length, before);
  await db
    .prepare('UPDATE notifications SET next_attempt_at=?')
    .bind('2000-01-01T00:00:00.000Z')
    .run();
  await dispatchNotificationsD1(db);
  const row = (await notifications()).find((n) => n.id === failedRow.id);
  assert.equal(row.status, 'sent');
  assert.equal(row.attempt_count, 2);
  assert.ok(row.sent_at);
  const logs = (
    await db
      .prepare(
        'SELECT status,attempt_no FROM notification_logs WHERE notification_id=? ORDER BY attempt_no',
      )
      .bind(row.id)
      .all()
  ).results;
  assert.deepEqual(
    logs.map((l) => `${l.status}:${l.attempt_no}`),
    ['failure:1', 'success:2'],
  );
  // 送信済みは再送しない
  const sentBefore = mails.length;
  await dispatchNotificationsD1(db);
  assert.equal(mails.length, sentBefore);
});

test('試行回数の上限に達した失敗は自動再送せず、その実行で exhausted として数える', async () => {
  await addTask('nd-a');
  await dispatchNotificationsD1(db);
  await db
    .prepare(
      "UPDATE notifications SET status='failed',sent_at=NULL,next_attempt_at=NULL,attempt_count=?",
    )
    .bind(MAX_DELIVERY_ATTEMPTS - 1)
    .run();
  status = 500;
  mails = [];
  const last = await dispatchNotificationsD1(db);
  assert.ok(last.exhausted >= 1);
  assert.ok(mails.length >= 1);
  await db.prepare('UPDATE notifications SET next_attempt_at=NULL').run();
  mails = [];
  const after = await dispatchNotificationsD1(db);
  assert.equal(mails.length, 0);
  assert.equal(after.exhausted, 0);
  assert.ok((await notifications()).every((n) => n.attempt_count <= MAX_DELIVERY_ATTEMPTS));
});

test('送信権の期限内は他のワーカーが送らず、期限切れなら引き取って送る', async () => {
  const now = new Date();
  await db
    .prepare(
      "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,status,created_at,claim_token,lease_until) VALUES ('lease-1',?,?,'email','info','t','b','pending',?,'other-worker',?)",
    )
    .bind(ids.caseA, ids.coupleA, now.toISOString(), new Date(now.getTime() + 60_000).toISOString())
    .run();
  await dispatchNotificationsD1(db);
  assert.equal(mails.length, 0);
  await db
    .prepare("UPDATE notifications SET lease_until=? WHERE id='lease-1'")
    .bind(new Date(now.getTime() - 1000).toISOString())
    .run();
  await dispatchNotificationsD1(db);
  assert.equal(mails.length, 1);
  const row = (await notifications()).find((n) => n.id === 'lease-1');
  assert.equal(row.status, 'sent');
  assert.equal(row.claim_token, null);
});

test('送信中に既読化されても、送信結果を残しつつ既読を維持する', async () => {
  await addTask('nd-a');
  beforeReply = () =>
    db
      .prepare(
        "UPDATE notifications SET read_at=?,status='read' WHERE channel='line' OR channel='email'",
      )
      .bind(new Date().toISOString())
      .run();
  await dispatchNotificationsD1(db);
  const row = (await notifications()).find((n) => n.channel === 'email');
  assert.equal(row.status, 'read');
  assert.ok(row.sent_at);
});

test('生成が失敗しても、作成済みの未送信は送り、失敗を結果で返す', async () => {
  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,status,created_at) VALUES ('queued-1',?,?,'email','info','t','b','queued',?)",
    )
    .bind(ids.caseA, ids.coupleA, now)
    .run();
  await addTask('nd-a');
  await db
    .prepare(
      "CREATE TRIGGER gen_fail BEFORE INSERT ON notifications WHEN NEW.event_on IS NOT NULL BEGIN SELECT RAISE(ABORT,'failure'); END",
    )
    .run();
  try {
    const result = await dispatchNotificationsD1(db);
    assert.equal(result.generationFailed, true);
    assert.equal(result.sent, 1);
    assert.equal((await notifications()).find((n) => n.id === 'queued-1').status, 'sent');
  } finally {
    await db.prepare('DROP TRIGGER gen_fail').run();
  }
});

test('1件の案件で生成に失敗しても、他の案件の通知は作り、失敗した案件を結果に残す', async () => {
  await addTask('nd-a');
  await db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES ('nd-b', ?, '宿題 nd-b', '2020-01-01', 'not_started', 'normal')",
    )
    .bind(ids.caseB)
    .run();
  await db
    .prepare(
      `CREATE TRIGGER gen_fail_a BEFORE INSERT ON notifications WHEN NEW.case_id='${ids.caseA}' AND NEW.event_on IS NOT NULL BEGIN SELECT RAISE(ABORT,'failure'); END`,
    )
    .run();
  try {
    const result = await dispatchNotificationsD1(db);
    assert.equal(result.generationFailed, true);
    assert.equal(result.detail.failedCases, 1);
    assert.equal(result.detail.firstFailedCaseId, ids.caseA);
    const rows = await notifications();
    assert.ok(rows.some((n) => n.case_id === ids.caseB && n.task_id === 'nd-b'));
    assert.ok(!rows.some((n) => n.case_id === ids.caseA && n.task_id === 'nd-a'));
  } finally {
    await db.prepare('DROP TRIGGER gen_fail_a').run();
  }
});

const manual = (extra = {}) => ({
  caseId: ids.caseA,
  recipientUserId: ids.coupleA,
  channel: 'email',
  notificationType: 'info',
  message: 'ご確認ください',
  ...extra,
});

test('手動送信: 同じ Idempotency-Key の再送は通知を増やさず、メールも再送しない', async () => {
  const key = '11111111-1111-4111-8111-111111111111';
  const first = await createNotification(db, planner, manual(), { idempotencyKey: key });
  assert.equal(first.delivered, true);
  const again = await createNotification(db, planner, manual(), { idempotencyKey: key });
  assert.equal(again.notificationId, first.notificationId);
  assert.equal(again.delivered, true);
  assert.equal(mails.length, 1);
  assert.equal((await notifications()).length, 1);
  // 同じキーで内容が違う要求は別の送信として扱わず拒否する
  await assert.rejects(
    createNotification(db, planner, manual({ message: '別の内容です' }), { idempotencyKey: key }),
    { code: 'CONFLICT' },
  );
  assert.equal((await notifications()).length, 1);
  // キーを付けなければ従来どおり、毎回新しい通知
  await createNotification(db, planner, manual());
  await createNotification(db, planner, manual());
  assert.equal((await notifications()).length, 3);
});

test('手動送信: 同じキーの同時要求でも1通だけ送る', async () => {
  const key = '22222222-2222-4222-8222-222222222222';
  const [a, b] = await Promise.all([
    createNotification(db, planner, manual(), { idempotencyKey: key }),
    createNotification(db, planner, manual(), { idempotencyKey: key }),
  ]);
  assert.equal(a.notificationId, b.notificationId);
  assert.equal(mails.length, 1);
  assert.equal((await notifications()).length, 1);
});

test('手動送信: 送信中の通知はバッチが拾って二重送信しない', async () => {
  let during;
  beforeReply = async () => {
    during = await dispatchNotificationsD1(db);
  };
  const result = await createNotification(db, planner, manual());
  assert.equal(result.delivered, true);
  assert.equal(during.sent + during.failed, 0);
  assert.equal(mails.length, 1);
  const row = (await notifications())[0];
  assert.equal(row.status, 'sent');
  assert.equal(row.claim_token, null);
  assert.equal(row.lease_until, null);
});

test('送信中に既読化され送信に失敗した通知も、再試行して送信日時を残す', async () => {
  await addTask('nd-a');
  status = 500;
  beforeReply = () =>
    db
      .prepare("UPDATE notifications SET read_at=?,status='read' WHERE channel IN ('line','email')")
      .bind(new Date().toISOString())
      .run();
  await dispatchNotificationsD1(db);
  const failed = (await notifications()).find((n) => n.channel === 'email');
  assert.equal(failed.status, 'read');
  assert.equal(failed.sent_at, null);
  assert.ok(failed.next_attempt_at);
  status = 200;
  beforeReply = null;
  await db
    .prepare('UPDATE notifications SET next_attempt_at=?')
    .bind('2000-01-01T00:00:00.000Z')
    .run();
  const before = mails.length;
  await dispatchNotificationsD1(db);
  const row = (await notifications()).find((n) => n.id === failed.id);
  assert.equal(mails.length, before + 1);
  assert.equal(row.status, 'read');
  assert.ok(row.sent_at);
});

test('手動送信が遅れて完了しても、バッチが取った送信権は解除しない', async () => {
  beforeReply = () =>
    db
      .prepare(
        "UPDATE notifications SET claim_token='batch-worker',lease_until=? WHERE status='pending'",
      )
      .bind(new Date(Date.now() + 60_000).toISOString())
      .run();
  await createNotification(db, planner, manual());
  const row = (await notifications())[0];
  assert.equal(row.claim_token, 'batch-worker');
  assert.equal(row.status, 'pending');
  assert.equal(row.sent_at, null);
});

test('最終試行で例外になっても失敗を確定し、exhausted として数える', async () => {
  await db
    .prepare(
      "INSERT INTO notifications(id,case_id,recipient_user_id,channel,notification_type,title,body,status,created_at,attempt_count) VALUES ('last-1',?,?,'email','info','t','b','failed',?,?)",
    )
    .bind(ids.caseA, ids.coupleA, new Date().toISOString(), MAX_DELIVERY_ATTEMPTS - 1)
    .run();
  await db
    .prepare(
      "CREATE TRIGGER finish_fail BEFORE UPDATE OF status ON notifications WHEN NEW.status='sent' BEGIN SELECT RAISE(ABORT,'failure'); END",
    )
    .run();
  try {
    const result = await dispatchNotificationsD1(db);
    assert.equal(result.exhausted, 1);
    const row = (await notifications()).find((n) => n.id === 'last-1');
    assert.equal(row.status, 'failed');
    assert.equal(row.claim_token, null);
    assert.equal(row.attempt_count, MAX_DELIVERY_ATTEMPTS);
  } finally {
    await db.prepare('DROP TRIGGER finish_fail').run();
  }
});
