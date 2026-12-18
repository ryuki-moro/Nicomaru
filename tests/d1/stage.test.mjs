// 演出ピン（#417）: 権限・状態の流れ・版の衝突・通知、と case_messages を作り直す migration。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { createVenueHall } from '../../src/lib/d1/halls.ts';
import { listMessages } from '../../src/lib/d1/messages.ts';
import {
  countUnreadNotifications,
  listOwnNotifications,
  openOwnNotification,
} from '../../src/lib/d1/notifications.ts';
import {
  loadStagePlan,
  reviewStagePlan,
  saveStagePlan,
  submitStagePlan,
} from '../../src/lib/d1/stage.ts';
import {
  stagePlanReviewSchema,
  stagePlanSaveSchema,
  venueHallSchema,
} from '../../src/lib/validation.ts';

const dir = 'cloudflare/migrations';
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
const apply = async (db, file) =>
  db.batch(
    (await readFile(`${dir}/${file}`, 'utf8'))
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => db.prepare(s)),
  );

let platform, db;
const actor = (role, id, venueId = ids.venueA) => ({
  id,
  role,
  venueId,
  authUserId: id,
  displayName: '検証',
  email: 'test@example.test',
});
const system = actor('system_admin', ids.system, null);
const adminA = actor('admin', ids.adminA);
const plannerA = actor('planner', ids.plannerA);
const plannerA2 = actor('planner', ids.plannerA2);
const plannerB = actor('planner', ids.plannerB, ids.venueB);
const coupleA = actor('couple', ids.coupleA);
const coupleB = actor('couple', ids.coupleB, ids.venueB);
const code = (promise, expected) => assert.rejects(promise, (e) => e.code === expected);

const flowers = {
  kind: 'flowers',
  label: '高砂の装花',
  note: null,
  x: 0.5,
  y: 0.1,
  heightM: null,
  path: null,
};
const route = {
  kind: 'route',
  label: '入場',
  note: '扉から高砂まで',
  x: 0,
  y: 0,
  heightM: null,
  path: [
    [0.5, 0.95],
    [0.5, 0.4],
    [0.5, 0.15],
  ],
};
const save = (user, version, pins, caseId = ids.caseA) =>
  saveStagePlan(db, user, caseId, stagePlanSaveSchema.parse({ version, pins }));
const review = async (user, decision, feedback = null, version) =>
  reviewStagePlan(
    db,
    user,
    ids.caseA,
    stagePlanReviewSchema.parse({
      decision,
      feedback,
      version:
        version ??
        (
          await db
            .prepare('SELECT version FROM stage_plans WHERE case_id=?')
            .bind(ids.caseA)
            .first()
        )?.version ??
        0,
    }),
  );
const events = async () =>
  (
    await db
      .prepare(
        "SELECT event_type FROM case_messages WHERE case_id=? AND kind='system' ORDER BY created_at, id",
      )
      .bind(ids.caseA)
      .all()
  ).results.map((r) => r.event_type);
const notices = async (recipient) =>
  (
    await db
      .prepare(
        'SELECT title, link_path FROM notifications WHERE case_id=? AND recipient_user_id=? ORDER BY created_at',
      )
      .bind(ids.caseA, recipient)
      .all()
  ).results;

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of files) await apply(db, file);
  await seedAppFixtures(db, encryptPii);
});

after(async () => platform?.dispose());

test('案件に会場が無いうちは演出を保存できない', async () => {
  const plan = await loadStagePlan(db, coupleA, ids.caseA);
  assert.deepEqual(plan, {
    status: 'draft',
    version: 0,
    feedback: null,
    submittedAt: null,
    pins: [],
  });
  await code(save(coupleA, 0, [flowers]), 'UNPROCESSABLE');

  const hall = await createVenueHall(
    db,
    adminA,
    ids.venueA,
    venueHallSchema.parse({
      name: 'ホール・ミナモ',
      hallShape: 'wide',
      widthM: 18,
      depthM: 12,
      takasagoX: 0.5,
      takasagoY: 0.12,
      active: true,
    }),
  );
  await db.prepare('UPDATE wedding_cases SET hall_id=? WHERE id=?').bind(hall.id, ids.caseA).run();
});

test('新郎新婦だけがピンを保存でき、版が進んでいれば 409 で断る', async () => {
  await code(save(plannerA, 0, [flowers]), 'FORBIDDEN');
  await code(save(adminA, 0, [flowers]), 'FORBIDDEN');
  await code(save(coupleB, 0, [flowers]), 'NOT_FOUND');
  assert.equal(await save(coupleA, 0, [flowers, route]), 1);
  // もう一人が古い版のまま保存すると衝突
  await code(save(coupleA, 0, [flowers]), 'CONFLICT');

  const plan = await loadStagePlan(db, plannerA, ids.caseA);
  assert.equal(plan.version, 1);
  assert.deepEqual(
    plan.pins.map((p) => [p.kind, p.label]),
    [
      ['flowers', '高砂の装花'],
      ['route', '入場'],
    ],
  );
  // ルートの始点がピンの位置になる
  const saved = plan.pins[1];
  assert.deepEqual([saved.x, saved.y], [0.5, 0.95]);
  assert.equal(saved.path.length, 3);
  // 他の利用者・別の式場からは見えない
  await code(loadStagePlan(db, plannerB, ids.caseA), 'NOT_FOUND');
});

test('保存し直してもピンの id は保たれ、別の案件の id は新しいピンとして扱う', async () => {
  const before = await loadStagePlan(db, coupleA, ids.caseA);
  const foreign = '10000000-0000-4000-8000-999999999999';
  await save(coupleA, before.version, [
    { ...before.pins[0], label: '装花（白）' },
    { ...before.pins[1] },
    { ...flowers, id: foreign, label: 'メイン装花' },
  ]);
  const after = await loadStagePlan(db, coupleA, ids.caseA);
  assert.deepEqual(
    after.pins.slice(0, 2).map((p) => p.id),
    before.pins.map((p) => p.id),
  );
  assert.equal(after.pins[0].label, '装花（白）');
  assert.notEqual(after.pins[2].id, foreign);
});

test('同じ版からの保存・提出が同時に来ても、通るのは1つだけで状態は巻き戻らない', async () => {
  const { version, pins } = await loadStagePlan(db, coupleA, ids.caseA);
  const results = await Promise.allSettled([
    save(coupleA, version, pins),
    save(coupleA, version, [flowers]),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.some((r) => r.status === 'rejected' && r.reason.code === 'CONFLICT'));
  // 書き込みが取り消されたほうのピンは残らない
  const after = await loadStagePlan(db, coupleA, ids.caseA);
  assert.equal(after.version, version + 1);
  assert.ok([pins.length, 1].includes(after.pins.length));
  // 提出と保存が同時に来ても、提出済みが下書きに戻らない
  await save(coupleA, after.version, pins);
  const current = (await loadStagePlan(db, coupleA, ids.caseA)).version;
  const raced = await Promise.allSettled([
    submitStagePlan(db, coupleA, ids.caseA, current),
    save(coupleA, current, [flowers]),
  ]);
  assert.equal(raced.filter((r) => r.status === 'fulfilled').length, 1);
  const plan = await loadStagePlan(db, coupleA, ids.caseA);
  if (raced[0].status === 'fulfilled') {
    assert.equal(plan.status, 'submitted');
    assert.equal(plan.pins.length, pins.length);
    // 次のテストのために下書きへ戻す
    await review(adminA, 'returned', '確認用');
    await db
      .prepare("UPDATE stage_plans SET status='draft', feedback=NULL WHERE case_id=?")
      .bind(ids.caseA)
      .run();
    await db.prepare('DELETE FROM notifications WHERE case_id=?').bind(ids.caseA).run();
    await db
      .prepare("DELETE FROM case_messages WHERE case_id=? AND kind='system'")
      .bind(ids.caseA)
      .run();
  } else {
    assert.equal(plan.status, 'draft');
  }
});

test('ルートは2点以上、ルート以外は点列を持たない', () => {
  assert.equal(
    stagePlanSaveSchema.safeParse({ version: 0, pins: [{ ...route, path: [[0.5, 0.5]] }] }).success,
    false,
  );
  assert.equal(
    stagePlanSaveSchema.safeParse({ version: 0, pins: [{ ...flowers, path: route.path }] }).success,
    false,
  );
  assert.equal(
    stagePlanSaveSchema.safeParse({ version: 0, pins: [{ ...flowers, x: 1.2 }] }).success,
    false,
  );
});

test('提出するとプランナーへ通知が届き、確認が終わるまで変更できない', async () => {
  const { version } = await loadStagePlan(db, coupleA, ids.caseA);
  await code(submitStagePlan(db, coupleA, ids.caseA, version - 1), 'CONFLICT');
  await code(submitStagePlan(db, plannerA, ids.caseA, version), 'FORBIDDEN');
  const unreadBefore = await countUnreadNotifications(db, plannerA);
  const submitted = await submitStagePlan(db, coupleA, ids.caseA, version);
  // 担当プランナーのベルに未読が1つ増える（#870）
  assert.equal(await countUnreadNotifications(db, plannerA), unreadBefore + 1);
  const plan = await loadStagePlan(db, coupleA, ids.caseA);
  assert.equal(plan.status, 'submitted');
  assert.equal(plan.version, submitted);
  assert.ok(plan.submittedAt);
  assert.deepEqual(await notices(ids.plannerA), [
    { title: '演出が提出されました', link_path: `/cases/${ids.caseA}#stage` },
  ]);
  assert.deepEqual(await events(), ['stage_submitted']);
  await code(save(coupleA, submitted, [flowers]), 'UNPROCESSABLE');
  await code(submitStagePlan(db, coupleA, ids.caseA, submitted), 'UNPROCESSABLE');
});

test('プランナーのお知らせは本人宛てだけを出し、押した1件だけ既読にして該当画面へ送る（#870）', async () => {
  const own = await listOwnNotifications(db, plannerA, 0);
  const stage = own.find((n) => n.title === '演出が提出されました');
  assert.ok(stage);
  assert.equal(stage.read_at, null);
  // 担当範囲の案件でも、他人宛て（新郎新婦宛てなど）は出さない
  assert.equal(
    (await listOwnNotifications(db, adminA, 0)).some((n) => n.id === stage.id),
    false,
  );
  // 他人宛ての id では既読にならず、行き先も返さない
  assert.equal(await openOwnNotification(db, adminA, stage.id), null);
  const unread = await countUnreadNotifications(db, plannerA);
  assert.equal(await openOwnNotification(db, plannerA, stage.id), `/cases/${ids.caseA}#stage`);
  assert.equal(await countUnreadNotifications(db, plannerA), unread - 1);
  // 外へ向く行き先は使わず、案件詳細へ送る
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO notifications (id, case_id, recipient_user_id, channel, notification_type, title, body, link_path, status, sent_at, created_at)
       VALUES (?,?,?,'in_app','info','外','外',?,'sent',?,?)`,
    )
    .bind(
      id,
      ids.caseA,
      ids.plannerA,
      '//evil.example',
      new Date().toISOString(),
      new Date().toISOString(),
    )
    .run();
  assert.equal(await openOwnNotification(db, plannerA, id), `/cases/${ids.caseA}`);
});

test('確定・差し戻しは担当プランナーと式場管理者だけ。差し戻すと再び編集できる', async () => {
  await code(review(coupleA, 'approved'), 'FORBIDDEN');
  // 担当でないプランナーとシステム管理者には案件が見えない
  await code(review(plannerA2, 'approved'), 'NOT_FOUND');
  await code(review(system, 'approved'), 'NOT_FOUND');
  await code(review(plannerB, 'approved'), 'NOT_FOUND');
  assert.equal(
    stagePlanReviewSchema.safeParse({ decision: 'returned', feedback: '', version: 1 }).success,
    false,
  );

  await review(adminA, 'returned', 'スクリーンの位置も入れてください');
  let plan = await loadStagePlan(db, coupleA, ids.caseA);
  assert.equal(plan.status, 'returned');
  assert.equal(plan.feedback, 'スクリーンの位置も入れてください');
  assert.deepEqual((await notices(ids.coupleA)).at(-1), {
    title: '演出の修正のお願い',
    link_path: '/mypage/stage',
  });
  await code(review(adminA, 'approved'), 'UNPROCESSABLE');

  // 保存しても「修正のお願い」の状態のまま
  const next = await save(coupleA, plan.version, [
    ...plan.pins,
    { kind: 'screen', label: 'スクリーン', note: null, x: 0.85, y: 0.1, heightM: 2.5, path: null },
  ]);
  assert.equal((await loadStagePlan(db, coupleA, ids.caseA)).status, 'returned');
  await submitStagePlan(db, coupleA, ids.caseA, next);
  await review(plannerA, 'approved');
  plan = await loadStagePlan(db, coupleA, ids.caseA);
  assert.equal(plan.status, 'approved');
  assert.equal(plan.pins.find((p) => p.kind === 'screen').heightM, 2.5);
  assert.deepEqual((await notices(ids.coupleA)).at(-1), {
    title: '演出が確定しました',
    link_path: '/mypage/stage',
  });
  await code(save(coupleA, plan.version, []), 'UNPROCESSABLE');
  assert.deepEqual(await events(), [
    'stage_submitted',
    'stage_returned',
    'stage_submitted',
    'stage_approved',
  ]);
  // チャットにも文面つきで出る
  const { items } = await listMessages(db, coupleA, ids.caseA, { limit: 50 });
  assert.ok(items.some((m) => m.body?.endsWith('演出を確定しました')));
});

test('アーカイブ済みの案件の演出は変更できない', async () => {
  await db
    .prepare("UPDATE wedding_cases SET archived_at='2027-07-01' WHERE id=?")
    .bind(ids.caseA)
    .run();
  try {
    // 新郎新婦にはアーカイブ済みの案件が見えない
    await code(save(coupleA, 0, []), 'NOT_FOUND');
    await code(review(adminA, 'approved'), 'UNPROCESSABLE');
  } finally {
    await db.prepare('UPDATE wedding_cases SET archived_at=NULL WHERE id=?').bind(ids.caseA).run();
  }
});

test('0036 の作り直しで、既存のチャット・参照・やることの出どころが消えない', async () => {
  const p = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  const d = p.env.DB;
  try {
    for (const f of files.filter((f) => f < '0036')) await apply(d, f);
    await seedAppFixtures(d, encryptPii);
    await d.batch([
      d
        .prepare(
          "INSERT INTO case_messages(id,case_id,sender_user_id,body_enc,created_at) VALUES ('m1',?,?,'enc','2026-12-01T00:00:00.000Z')",
        )
        .bind(ids.caseA, ids.coupleA),
      d
        .prepare(
          "INSERT INTO case_messages(id,case_id,kind,event_type,actor_user_id,created_at,dedupe_key) VALUES ('m2',?,'system','seating_submitted',?,'2026-12-01T00:00:01.000Z','k1')",
        )
        .bind(ids.caseA, ids.coupleA),
      d
        .prepare(
          "INSERT INTO case_message_refs(message_id,position,ref_type,ref_id) VALUES ('m1',0,'task','task-caseA'),('m2',0,'seating',?)",
        )
        .bind(ids.caseA),
      d.prepare("UPDATE case_tasks SET source_message_id='m1' WHERE id='task-caseA'"),
    ]);
    await apply(
      d,
      files.find((f) => f.startsWith('0036')),
    );
    const messages = (
      await d.prepare('SELECT id,kind,event_type,dedupe_key FROM case_messages ORDER BY id').all()
    ).results;
    assert.deepEqual(messages, [
      { id: 'm1', kind: 'user', event_type: null, dedupe_key: null },
      { id: 'm2', kind: 'system', event_type: 'seating_submitted', dedupe_key: 'k1' },
    ]);
    assert.equal((await d.prepare('SELECT COUNT(*) AS n FROM case_message_refs').first()).n, 2);
    assert.equal(
      (await d.prepare("SELECT source_message_id FROM case_tasks WHERE id='task-caseA'").first())
        .source_message_id,
      'm1',
    );
    // 新しい種類を入れられ、消すと参照も消える（外部キーが新しい表につながっている）
    await d
      .prepare(
        "INSERT INTO case_messages(id,case_id,kind,event_type,created_at) VALUES ('m3',?,'system','stage_approved','2026-12-02T00:00:00.000Z')",
      )
      .bind(ids.caseA)
      .run();
    await d.prepare("DELETE FROM case_messages WHERE id='m1'").run();
    assert.equal((await d.prepare('SELECT COUNT(*) AS n FROM case_message_refs').first()).n, 1);
    assert.equal(
      (await d.prepare("SELECT source_message_id FROM case_tasks WHERE id='task-caseA'").first())
        .source_message_id,
      null,
    );
    // 一意索引も作り直されている
    await assert.rejects(
      d
        .prepare(
          "INSERT INTO case_messages(id,case_id,kind,event_type,created_at,dedupe_key) VALUES ('m4',?,'system','task_overdue','2026-12-02T00:00:00.000Z','k1')",
        )
        .bind(ids.caseA)
        .run(),
    );
  } finally {
    await p.dispose();
  }
});
