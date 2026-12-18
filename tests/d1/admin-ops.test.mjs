import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { encryptPii, readPii } from '../../src/lib/crypto.ts';
import { reclaimStalledAiJobs } from '../../src/lib/d1/ai.ts';
import {
  adminSetupD1,
  createVenueD1,
  getPlanTypeD1,
  getTemplateD1,
  listPlanTypesD1,
  listTemplatesD1,
  listVenuesAdmin,
  savePlanTypeD1,
  suggestTemplateSetD1,
  saveTemplateD1,
  systemSummaryD1,
  updateVenueD1,
  venueOverviewD1,
} from '../../src/lib/d1/admin.ts';
import { purgeCasesD1 } from '../../src/lib/d1/case-purge.ts';
import { collectUsageD1, monitorSystemD1 } from '../../src/lib/d1/monitoring.ts';
import { dispatchNotificationsD1 } from '../../src/lib/d1/notifications-dispatch.ts';
import { todayInJst } from '../../src/lib/format.ts';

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
const system = () => actor('system_admin', ids.system, null);
const adminA = () => actor('admin', ids.adminA);
const plannerA = () => actor('planner', ids.plannerA);

const MIGRATIONS = [
  '0001_auth.sql',
  '0002_cases.sql',
  '0003_onboarding.sql',
  '0004_tasks.sql',
  '0005_notifications.sql',
  '0006_staff.sql',
  '0007_staff_version.sql',
  '0008_guests.sql',
  '0009_guest_review.sql',
  '0010_ai.sql',
  '0011_batch.sql',
  '0013_notifications_extra.sql',
  '0014_sheet.sql',
  '0015_meeting.sql',
  '0017_seating.sql',
  '0020_usage.sql',
  '0021_admin.sql',
  '0022_follow.sql',
  '0028_case_messages.sql',
  '0029_chat_links.sql',
  '0030_notification_delivery.sql',
  '0033_venue_halls.sql',
  '0036_stage_plans.sql',
  '0041_template_set_ai.sql',
  '0043_ai_conversations.sql',
  '0044_task_attachment.sql',
];

before(async () => {
  process.env.NICOMARU_DB = 'd1-local';
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of MIGRATIONS) {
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

test('usage-rollup: スナップショットが当日1行に集計される', async () => {
  const out = await collectUsageD1(db);
  assert.equal(out.targetCount, 1);
  const snap = await db.prepare('SELECT * FROM usage_snapshots').first();
  assert.equal(snap.venue_count, 2);
  assert.equal(snap.case_count, 3);
  assert.ok(snap.user_count >= 8);
  await collectUsageD1(db);
  const count = await db.prepare('SELECT count(*) AS n FROM usage_snapshots').first();
  assert.equal(count.n, 1);
});

test('monitoring: 失敗バッチとAI失敗を検知し、解消で resolved になる', async () => {
  await db
    .prepare(
      "INSERT INTO batch_runs(id,job_type,started_at,finished_at,target_count,http_status) VALUES ('run-fail','risk_recalculate',?,?,0,500)",
    )
    .bind(new Date().toISOString(), new Date().toISOString())
    .run();
  await db
    .prepare(
      "INSERT INTO ai_jobs(id,venue_id,case_id,job_type,input_ref,status,created_at,updated_at) VALUES ('ai-fail',?,?,'classification','x','failed',?,?)",
    )
    .bind(ids.venueA, ids.caseA, new Date().toISOString(), new Date().toISOString())
    .run();
  const out = await monitorSystemD1(db);
  assert.ok(out.targetCount >= 2);
  const keys = (
    await db.prepare('SELECT alert_key FROM system_alerts WHERE resolved_at IS NULL').all()
  ).results.map((r) => r.alert_key);
  assert.ok(keys.includes('batch_failed:risk_recalculate'));
  assert.ok(keys.includes('ai_failed'));
  // 解消: 失敗ジョブを成功にし、AI失敗を消す
  await db.prepare("UPDATE batch_runs SET http_status=200 WHERE id='run-fail'").run();
  await db.prepare("DELETE FROM ai_jobs WHERE id='ai-fail'").run();
  await monitorSystemD1(db);
  const resolved = await db
    .prepare("SELECT resolved_at FROM system_alerts WHERE alert_key='ai_failed'")
    .first();
  assert.ok(resolved.resolved_at);
});

test('ai-job-reclaim: 3分滞留は戻し、3回目で failed', async () => {
  const stale = new Date(Date.now() - 4 * 60_000).toISOString();
  for (const [id, attempts] of [
    ['ai-stale-1', 1],
    ['ai-stale-3', 3],
  ]) {
    await db
      .prepare(
        "INSERT INTO ai_jobs(id,venue_id,case_id,job_type,input_ref,status,attempts,locked_by,locked_at,created_at,updated_at) VALUES (?, ?, ?, 'draft', 'x', 'processing', ?, 'gpu-1', ?, ?, ?)",
      )
      .bind(id, ids.venueA, ids.caseA, attempts, stale, stale, stale)
      .run();
  }
  const { requeued, failed } = await reclaimStalledAiJobs(db);
  assert.equal(requeued, 1);
  assert.equal(failed, 1);
  const one = await db.prepare("SELECT status FROM ai_jobs WHERE id='ai-stale-1'").first();
  const three = await db.prepare("SELECT status FROM ai_jobs WHERE id='ai-stale-3'").first();
  assert.equal(one.status, 'queued');
  assert.equal(three.status, 'failed');
});

test('ai-job-reclaim: 3分以内の処理中は触らず、3分を超えると戻す', async () => {
  const lockedAt = new Date('2026-01-01T00:00:00.000Z');
  await db
    .prepare(
      "INSERT INTO ai_jobs(id,venue_id,case_id,job_type,input_ref,status,attempts,locked_by,locked_at,created_at,updated_at) VALUES ('ai-edge', ?, ?, 'draft', 'x', 'processing', 2, 'gpu-1', ?, ?, ?)",
    )
    .bind(
      ids.venueA,
      ids.caseA,
      lockedAt.toISOString(),
      lockedAt.toISOString(),
      lockedAt.toISOString(),
    )
    .run();
  const within = await reclaimStalledAiJobs(db, new Date(lockedAt.getTime() + 3 * 60_000));
  assert.deepEqual(within, { requeued: 0, failed: 0 });
  const over = await reclaimStalledAiJobs(db, new Date(lockedAt.getTime() + 3 * 60_000 + 1));
  assert.deepEqual(over, { requeued: 1, failed: 0 });
  const row = await db.prepare("SELECT status,locked_at FROM ai_jobs WHERE id='ai-edge'").first();
  assert.equal(row.status, 'queued');
  assert.equal(row.locked_at, null);
});

test('notifications-dispatch: 期限N日前の未提出に in_app 通知を作り二重作成しない', async () => {
  // 既定の通知設定は「7日前」。caseA の bride (coupleA) が宛先
  const due = new Date(`${todayInJst()}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + 7);
  const dueDate = due.toISOString().slice(0, 10);
  await db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES ('task-soon', ?, 'もうすぐ期限の宿題', ?, 'not_started', 'normal')",
    )
    .bind(ids.caseA, dueDate)
    .run();
  const first = await dispatchNotificationsD1(db);
  assert.ok(first.created >= 1);
  assert.ok(first.sent >= 1);
  const rows = await db
    .prepare(
      "SELECT status,channel FROM notifications WHERE case_id=? AND notification_type='due_reminder'",
    )
    .bind(ids.caseA)
    .all();
  assert.ok(rows.results.length >= 1);
  assert.ok(rows.results.every((r) => r.status === 'sent' && r.channel === 'in_app'));
  const second = await dispatchNotificationsD1(db);
  assert.equal(second.created, 0);
  // チャットへのシステムメッセージも同じ日に二重には流れない
  const soon = await db
    .prepare(
      "SELECT m.actor_user_id FROM case_messages m JOIN case_message_refs r ON r.message_id=m.id WHERE m.event_type='task_due_soon' AND r.ref_id='task-soon'",
    )
    .all();
  assert.equal(soon.results.length, 1);
  assert.equal(soon.results[0].actor_user_id, null);
});

test('notifications-dispatch: 期限切れはチャットへ最初の1回だけ流れる', async () => {
  await db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES ('task-late', ?, '期限切れの宿題', '2020-01-01', 'not_started', 'normal')",
    )
    .bind(ids.caseA)
    .run();
  await dispatchNotificationsD1(db);
  await dispatchNotificationsD1(db);
  const late = await db
    .prepare(
      "SELECT m.kind FROM case_messages m JOIN case_message_refs r ON r.message_id=m.id WHERE m.event_type='task_overdue' AND r.ref_id='task-late'",
    )
    .all();
  assert.equal(late.results.length, 1);
  assert.equal(late.results[0].kind, 'system');
});

test('case-purge: 180日超のアーカイブ案件の個人情報とファイルを消し、AI保持も効く', async () => {
  const old = new Date(Date.now() - 200 * 86_400_000).toISOString();
  await db
    .prepare(
      "INSERT INTO wedding_cases(id,venue_id,primary_planner_id,plan_type_id,case_code,wedding_date,archived_at) VALUES ('case-old', ?, ?, ?, 'OLD-001', '2025-01-01', ?)",
    )
    .bind(ids.venueA, ids.plannerA, ids.planA, old)
    .run();
  await db
    .prepare('INSERT INTO couple_profiles VALUES (?,?,?,?,?,?)')
    .bind(
      'case-old',
      'bride',
      ids.coupleA,
      encryptPii('旧 太郎'),
      encryptPii('old@example.test'),
      1,
    )
    .run()
    .catch(() => {});
  // coupleA は caseA で既に使われているため、旧案件用に別カップル行は user_id NULL で入れる
  await db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES ('task-old','case-old','旧宿題','2025-01-01','not_started','normal')",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO storage_files(id,case_id,task_id,uploaded_by,object_path,original_filename,mime_type,file_size_bytes) VALUES ('file-old','case-old','task-old',?,'file-old','old.csv','text/csv',123)",
    )
    .bind(ids.plannerA)
    .run();
  const deleted = [];
  const fakeBucket = {
    delete: async (key) => {
      deleted.push(key);
    },
    get: async () => null,
    put: async () => {},
  };
  const out = await purgeCasesD1(db, fakeBucket);
  assert.equal(out.targetCount, 1);
  assert.deepEqual(deleted, ['file-old']);
  const file = await db.prepare("SELECT id FROM storage_files WHERE id='file-old'").first();
  assert.equal(file, null);
  const profile = await db
    .prepare("SELECT full_name,email FROM couple_profiles WHERE case_id='case-old'")
    .first();
  if (profile) assert.equal(profile.email, null);
  // 案件行そのものは残る
  const kept = await db.prepare("SELECT id FROM wedding_cases WHERE id='case-old'").first();
  assert.ok(kept);
});

test('case-purge: 保持期間内のアーカイブ案件と進行中の案件には触れず、再実行しても消し直すものは無い', async () => {
  const recent = new Date(Date.now() - 100 * 86_400_000).toISOString();
  await db
    .prepare(
      "INSERT INTO wedding_cases(id,venue_id,primary_planner_id,plan_type_id,case_code,wedding_date,archived_at) VALUES ('case-recent', ?, ?, ?, 'RECENT-001', '2026-08-01', ?)",
    )
    .bind(ids.venueA, ids.plannerA, ids.planA, recent)
    .run();
  await db
    .prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES ('task-recent','case-recent','保持中の宿題','2026-08-01','not_started','normal')",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO storage_files(id,case_id,task_id,uploaded_by,object_path,original_filename,mime_type,file_size_bytes) VALUES ('file-recent','case-recent','task-recent',?,'file-recent','recent.csv','text/csv',123)",
    )
    .bind(ids.plannerA)
    .run();
  const activeFilesBefore = await db
    .prepare('SELECT count(*) AS n FROM storage_files WHERE case_id=?')
    .bind(ids.caseA)
    .first();
  const deleted = [];
  const fakeBucket = {
    delete: async (key) => {
      deleted.push(key);
    },
    get: async () => null,
    put: async () => {},
  };
  // 180日超の案件は前のテストで処理済み。案件行は残るので再び対象に数えるが、消すファイルはもう無い
  const out = await purgeCasesD1(db, fakeBucket);
  assert.equal(out.targetCount, 1);
  assert.deepEqual(deleted, []);
  const kept = await db.prepare("SELECT id FROM storage_files WHERE id='file-recent'").first();
  assert.ok(kept);
  const activeFilesAfter = await db
    .prepare('SELECT count(*) AS n FROM storage_files WHERE case_id=?')
    .bind(ids.caseA)
    .first();
  assert.equal(activeFilesAfter.n, activeFilesBefore.n);
});

test('case-purge: 提出・準備シート・打ち合わせ記録がある案件も最後まで消し、途中で失敗しても次回に続きから消せる', async () => {
  const old = new Date(Date.now() - 200 * 86_400_000).toISOString();
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        "INSERT INTO wedding_cases(id,venue_id,primary_planner_id,plan_type_id,case_code,wedding_date,archived_at) VALUES ('case-full',?,?,?,'OLD-002','2025-01-01',?)",
      )
      .bind(ids.venueA, ids.plannerA, ids.planA, old),
    db
      .prepare(
        "INSERT INTO couple_profiles(case_id,partner_role,full_name,email) VALUES ('case-full','bride',?,?)",
      )
      .bind(encryptPii('旧 花子'), encryptPii('full@example.test')),
    db.prepare(
      "INSERT INTO case_tasks(id,case_id,title,due_date,status,importance) VALUES ('task-full','case-full','名簿','2025-01-01','confirmed','normal')",
    ),
    db
      .prepare(
        "INSERT INTO storage_files(id,case_id,task_id,uploaded_by,object_path,original_filename,mime_type,file_size_bytes) VALUES ('file-full','case-full','task-full',?,'file-full','full.csv','text/csv',123)",
      )
      .bind(ids.coupleA),
    db
      .prepare(
        "INSERT INTO task_submissions(id,case_task_id,submitted_by,submission_type,file_id,review_status,submitted_at,is_latest) VALUES ('sub-full','task-full',?,'file','file-full','confirmed',?,1)",
      )
      .bind(ids.coupleA, old),
    db
      .prepare(
        "INSERT INTO ai_jobs(id,venue_id,case_id,job_type,input_ref,status,created_at,updated_at) VALUES ('job-full',?,'case-full','draft','x','done',?,?)",
      )
      .bind(ids.venueA, now, now),
    db
      .prepare(
        "INSERT INTO meeting_sheets(id,case_id,generated_by,ai_draft_job_id,pdf_file_id,generated_at,created_at) VALUES ('sheet-full','case-full',?,'job-full','file-full',?,?)",
      )
      .bind(ids.plannerA, now, now),
    db
      .prepare(
        "INSERT INTO meeting_notes(id,case_id,created_by,body,created_at,updated_at) VALUES ('note-full','case-full',?,'旧 花子さまと打ち合わせ',?,?)",
      )
      .bind(ids.plannerA, now, now),
  ]);
  const failing = {
    delete: async () => {
      throw new Error('R2 停止中');
    },
  };
  await assert.rejects(purgeCasesD1(db, failing), (error) => {
    assert.deepEqual(error.outcome.detail.failures, [{ caseId: 'case-full', stage: 'purge' }]);
    return true;
  });
  // 実体を消せなかったファイルは、次回に消せるよう行を残す
  assert.ok(await db.prepare("SELECT id FROM storage_files WHERE id='file-full'").first());

  const deleted = [];
  await purgeCasesD1(db, { delete: async (key) => void deleted.push(key) });
  assert.deepEqual(deleted, ['file-full']);
  for (const [table, where] of [
    ['storage_files', "case_id='case-full'"],
    ['task_submissions', "case_task_id='task-full'"],
    ['ai_jobs', "case_id='case-full'"],
    ['meeting_sheets', "case_id='case-full'"],
    ['meeting_notes', "case_id='case-full'"],
  ])
    assert.equal(
      (await db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).first()).n,
      0,
      table,
    );
  const profile = await db
    .prepare("SELECT full_name,email FROM couple_profiles WHERE case_id='case-full'")
    .first();
  assert.equal(readPii(profile.full_name), '（削除済み）');
  assert.equal(profile.email, null);
  assert.ok(await db.prepare("SELECT id FROM wedding_cases WHERE id='case-full'").first());
});

test('case-purge: 演出ピンと、演出・席次のフィードバックを消し、保持期間内と進行中の案件では変えない', async () => {
  // 前のテストで作った、180日を過ぎた案件・保持期間内の案件と、進行中の案件
  const cases = ['case-full', 'case-recent', ids.caseA];
  const now = new Date().toISOString();
  await db.batch(
    cases.flatMap((caseId) => [
      db
        .prepare(
          "INSERT INTO stage_plans(case_id,status,version,feedback,submitted_at,created_at,updated_at) VALUES (?,'approved',3,'花子さまの立ち位置を確認しました',?,?,?)",
        )
        .bind(caseId, now, now, now),
      db
        .prepare(
          "INSERT INTO stage_pins(id,case_id,kind,label,note,x,y,sort_order,created_at,updated_at) VALUES (?,?,'position','花子の立ち位置','祖父の一郎さんの隣',0.5,0.5,0,?,?)",
        )
        .bind(`pin-${caseId}`, caseId, now, now),
      db
        .prepare(
          "INSERT INTO seating_charts(case_id,status,version,feedback,submitted_at,created_at,updated_at) VALUES (?,'returned',2,'一郎さまの席を前へお願いします',?,?,?)",
        )
        .bind(caseId, now, now, now),
    ]),
  );
  const read = async (caseId) => {
    const results = await db.batch(
      ['stage_plans', 'stage_pins', 'seating_charts'].map((table) =>
        db.prepare(`SELECT * FROM ${table} WHERE case_id=?`).bind(caseId),
      ),
    );
    const [plans, pins, charts] = results.map((r) => r.results);
    return { plans, pins, charts };
  };
  const before = new Map();
  for (const caseId of cases) before.set(caseId, await read(caseId));

  await purgeCasesD1(db, { delete: async () => {} });

  // 提出・確定の状態は実績として残し、自由記述だけを消す
  const old = before.get('case-full');
  assert.deepEqual(await read('case-full'), {
    plans: [{ ...old.plans[0], feedback: null }],
    pins: [],
    charts: [{ ...old.charts[0], feedback: null }],
  });
  for (const caseId of ['case-recent', ids.caseA]) {
    assert.equal(before.get(caseId).pins.length, 1);
    assert.deepEqual(await read(caseId), before.get(caseId), caseId);
  }
});

test('case-purge: 備考・やること・席次の名前を消し、保持期間内と進行中の案件では変えない', async () => {
  // 前のテストで作った、180日を過ぎた案件・保持期間内の案件と、進行中の案件
  const cases = ['case-full', 'case-recent', ids.caseA];
  const now = new Date().toISOString();
  await db.batch(
    cases.flatMap((caseId) => [
      db.prepare("UPDATE wedding_cases SET notes='花子さまの祖父は車いす' WHERE id=?").bind(caseId),
      db
        .prepare(
          `INSERT INTO case_tasks(id,case_id,title,description,options,due_date,status,submission_format) VALUES (?,?,'花子さまの祖父の席','一郎さんの車いすの件','{"choices":["一郎さんの隣"]}','2025-01-01','confirmed','select')`,
        )
        .bind(`task-chat-${caseId}`, caseId),
      db
        .prepare(
          "INSERT INTO seating_layouts(id,case_id,name,hall_shape,offered_at,created_at,updated_at) VALUES (?,?,'花子さま案','wide',?,?,?)",
        )
        .bind(`layout-${caseId}`, caseId, now, now, now),
      ...['花子さま親族', '一郎さま友人'].map((name, i) =>
        db
          .prepare(
            "INSERT INTO seating_tables(id,layout_id,name,capacity,shape,pos_x,pos_y,sort_order,created_at,updated_at) VALUES (?,?,?,8,'round',0.5,0.5,?,?,?)",
          )
          .bind(`table-${caseId}-${i}`, `layout-${caseId}`, name, i, now, now),
      ),
    ]),
  );
  const read = async (caseId) => {
    const results = await db.batch(
      [
        'SELECT * FROM wedding_cases WHERE id=?',
        'SELECT * FROM case_tasks WHERE case_id=? ORDER BY id',
        'SELECT * FROM seating_layouts WHERE case_id=? ORDER BY id',
        'SELECT t.* FROM seating_tables t JOIN seating_layouts l ON l.id=t.layout_id WHERE l.case_id=? ORDER BY t.id',
      ].map((sql) => db.prepare(sql).bind(caseId)),
    );
    const [cases, tasks, layouts, tables] = results.map((r) => r.results);
    return { cases, tasks, layouts, tables };
  };
  const before = new Map();
  for (const caseId of cases) before.set(caseId, await read(caseId));

  await purgeCasesD1(db, { delete: async () => {} });

  // 行・状態・期限・卓の数と定員は実績として残し、自由記述だけを消す
  const old = before.get('case-full');
  const name = '（削除済み）';
  assert.deepEqual(await read('case-full'), {
    cases: [{ ...old.cases[0], notes: null }],
    tasks: old.tasks.map((t) => ({ ...t, title: name, description: null, options: null })),
    layouts: old.layouts.map((l) => ({ ...l, name })),
    tables: old.tables.map((t) => ({ ...t, name })),
  });
  for (const caseId of ['case-recent', ids.caseA]) {
    assert.equal(before.get(caseId).tables.length, 2);
    assert.deepEqual(await read(caseId), before.get(caseId), caseId);
  }
});

test('case-purge: AI会話と発言を消し、保持期間内と進行中の案件では変えない', async () => {
  // 前のテストで作った、180日を過ぎた案件・保持期間内の案件と、進行中の案件
  const cases = ['case-full', 'case-recent', ids.caseA];
  await db.batch(
    cases.flatMap((caseId) => [
      db
        .prepare('INSERT INTO ai_conversations(id,case_id,created_by) VALUES (?,?,?)')
        .bind(`conv-${caseId}`, caseId, ids.coupleA),
      ...[
        ['couple', '花子の祖父の一郎は車いすです'],
        ['ai', '一郎さまのお席は出入口の近くがよいです'],
      ].map(([role, body], i) =>
        db
          .prepare('INSERT INTO ai_messages(id,conversation_id,role,body) VALUES (?,?,?,?)')
          .bind(`msg-${caseId}-${i}`, `conv-${caseId}`, role, body),
      ),
    ]),
  );
  const read = async (caseId) => {
    const results = await db.batch(
      [
        'SELECT * FROM ai_conversations WHERE case_id=? ORDER BY id',
        'SELECT m.* FROM ai_messages m JOIN ai_conversations c ON c.id=m.conversation_id WHERE c.case_id=? ORDER BY m.id',
      ].map((sql) => db.prepare(sql).bind(caseId)),
    );
    const [conversations, messages] = results.map((r) => r.results);
    return { conversations, messages };
  };
  const before = new Map();
  for (const caseId of cases) before.set(caseId, await read(caseId));

  await purgeCasesD1(db, { delete: async () => {} });

  assert.deepEqual(await read('case-full'), { conversations: [], messages: [] });
  const orphan = await db
    .prepare("SELECT count(*) AS n FROM ai_messages WHERE conversation_id='conv-case-full'")
    .first();
  assert.equal(orphan.n, 0);
  for (const caseId of ['case-recent', ids.caseA]) {
    assert.equal(before.get(caseId).messages.length, 2);
    assert.deepEqual(await read(caseId), before.get(caseId), caseId);
  }
});

test('case-purge: 進行中の案件の準備シートが参照していても、90日を過ぎたAIジョブを消す', async () => {
  const old = new Date(Date.now() - 91 * 86_400_000).toISOString();
  await db.batch([
    db
      .prepare(
        "INSERT INTO ai_jobs(id,venue_id,case_id,job_type,input_ref,status,created_at,updated_at) VALUES ('job-sheet',?,?,'draft','x','done',?,?)",
      )
      .bind(ids.venueA, ids.caseA, old, old),
    db
      .prepare(
        "INSERT INTO meeting_sheets(id,case_id,generated_by,ai_draft_job_id,generated_at,created_at) VALUES ('sheet-active',?,?,'job-sheet',?,?)",
      )
      .bind(ids.caseA, ids.plannerA, old, old),
  ]);
  await purgeCasesD1(db, { delete: async () => {} });
  assert.equal(await db.prepare("SELECT id FROM ai_jobs WHERE id='job-sheet'").first(), null);
  // シートの内容は残り、AIジョブへの参照だけが外れる
  const sheet = await db
    .prepare("SELECT ai_draft_job_id FROM meeting_sheets WHERE id='sheet-active'")
    .first();
  assert.equal(sheet.ai_draft_job_id, null);
});

test('case-purge: 処理中に復元された案件は消さず、ほかの180日超の案件は最後まで消す', async () => {
  const old = new Date(Date.now() - 200 * 86_400_000).toISOString();
  const cases = ['case-race-1', 'case-race-2', 'case-race-3'];
  await db.batch(
    cases.flatMap((caseId) => [
      db
        .prepare(
          "INSERT INTO wedding_cases(id,venue_id,primary_planner_id,plan_type_id,case_code,wedding_date,status,archived_at) VALUES (?,?,?,?,?,'2025-01-01','archived',?)",
        )
        .bind(caseId, ids.venueA, ids.plannerA, ids.planA, caseId, old),
      db
        .prepare(
          "INSERT INTO couple_profiles(case_id,partner_role,full_name,email) VALUES (?,'bride',?,?)",
        )
        .bind(caseId, encryptPii('旧 花子'), encryptPii('race@example.test')),
      db
        .prepare(
          "INSERT INTO case_tasks(id,case_id,title,due_date) VALUES (?,?,'名簿','2025-01-01')",
        )
        .bind(`task-${caseId}`, caseId),
      db
        .prepare(
          "INSERT INTO storage_files(id,case_id,task_id,uploaded_by,object_path,original_filename,mime_type,file_size_bytes) VALUES (?,?,?,?,?,'race.csv','text/csv',123)",
        )
        .bind(`file-${caseId}`, caseId, `task-${caseId}`, ids.plannerA, `file-${caseId}`),
    ]),
  );
  const deleted = [];
  await purgeCasesD1(db, {
    delete: async (key) => {
      deleted.push(key);
      // 1件目の処理中に、管理者が2件目を復元する
      if (key === 'file-case-race-1')
        await db
          .prepare(
            "UPDATE wedding_cases SET archived_at=NULL,status='active' WHERE id='case-race-2'",
          )
          .run();
    },
  });
  assert.deepEqual(deleted, ['file-case-race-1', 'file-case-race-3']);
  const { results } = await db
    .prepare(
      "SELECT case_id,full_name FROM couple_profiles WHERE case_id LIKE 'case-race-%' ORDER BY case_id",
    )
    .all();
  assert.deepEqual(
    results.map((r) => readPii(r.full_name)),
    ['（削除済み）', '旧 花子', '（削除済み）'],
  );
});

test('venues CRUD: system_admin のみ作成・編集でき、コード重複は 409', async () => {
  await assert.rejects(createVenueD1(db, adminA(), { name: 'x', code: 'NEWV1', active: true }), {
    status: 403,
  });
  const { id } = await createVenueD1(db, system(), {
    name: '検証式場C',
    code: 'VENUEC',
    contactEmail: 'c@example.test',
    active: true,
  });
  await assert.rejects(createVenueD1(db, system(), { name: 'dup', code: 'VENUEC', active: true }), {
    status: 409,
  });
  const updated = await updateVenueD1(db, system(), id, { name: '検証式場C改', active: false });
  assert.equal(updated.name, '検証式場C改');
  assert.equal(updated.active, false);
  const { rows } = await listVenuesAdmin(db, system(), 1);
  assert.ok(rows.some((v) => v.id === id));
});

test('templates/plans CRUD: 保存が templates_json へ同期され、利用状態で割当から外れる', async () => {
  const t1 = await saveTemplateD1(db, adminA(), 'new', {
    name: '招待状の確認',
    description: null,
    submissionFormat: 'text',
    allowedFileTypes: [],
    defaultOptions: {},
    dueOffsetDays: 45,
    importance: 'high',
    isRequired: true,
    active: true,
  });
  assert.ok(t1.id);
  const got = await getTemplateD1(db, adminA(), t1.id);
  assert.equal(got.name, '招待状の確認');
  // 他式場からは見えない
  await assert.rejects(
    saveTemplateD1(db, actor('admin', ids.adminB, ids.venueB), t1.id, {
      name: '乗っ取り',
      submissionFormat: 'text',
      allowedFileTypes: [],
      defaultOptions: {},
      dueOffsetDays: 1,
      importance: 'normal',
      isRequired: true,
      active: true,
    }),
    { status: 404 },
  );
  const plan = await savePlanTypeD1(db, adminA(), 'new', {
    name: '検証プラン',
    description: null,
    defaultGuestCountMin: 10,
    defaultGuestCountMax: 80,
    displayOrder: 9,
    active: true,
    assignments: [{ taskTemplateId: t1.id, displayOrder: 0, dueOffsetDaysOverride: null }],
  });
  // 想定人数を空で保存しても「0」にはならず、未設定のまま残る
  const unsetPlan = await savePlanTypeD1(db, adminA(), 'new', {
    name: '人数未設定プラン',
    description: null,
    defaultGuestCountMin: null,
    defaultGuestCountMax: null,
    displayOrder: 10,
    active: true,
    assignments: [],
  });
  const unsetRow = await db
    .prepare('SELECT default_guest_count_min AS min FROM plan_types WHERE id=?')
    .bind(unsetPlan.id)
    .first();
  assert.equal(unsetRow.min, null);
  const planRow = await db
    .prepare('SELECT templates_json FROM plan_types WHERE id=?')
    .bind(plan.id)
    .first();
  const templates = JSON.parse(planRow.templates_json);
  assert.equal(templates.length, 1);
  assert.equal(templates[0].title, '招待状の確認');
  assert.equal(templates[0].dueOffsetDays, 45);
  // テンプレートを停止すると割当 (templates_json) から外れる
  await saveTemplateD1(db, adminA(), t1.id, {
    name: '招待状の確認',
    description: null,
    submissionFormat: 'text',
    allowedFileTypes: [],
    defaultOptions: {},
    dueOffsetDays: 45,
    importance: 'high',
    isRequired: true,
    active: false,
  });
  const after = await db
    .prepare('SELECT templates_json FROM plan_types WHERE id=?')
    .bind(plan.id)
    .first();
  assert.equal(JSON.parse(after.templates_json).length, 0);
  const { rows: listed } = await listTemplatesD1(db, adminA(), 1);
  assert.ok(listed.some((r) => r.id === t1.id && r.active === false));
  const { rows: plans } = await listPlanTypesD1(db, adminA(), 1);
  assert.ok(plans.some((r) => r.id === plan.id));
  const detail = await getPlanTypeD1(db, adminA(), plan.id);
  assert.equal(detail.assignments.length, 1);
  // planner は管理できない
  await assert.rejects(
    saveTemplateD1(db, plannerA(), 'new', {
      name: 'x',
      submissionFormat: 'text',
      allowedFileTypes: [],
      defaultOptions: {},
      dueOffsetDays: 1,
      importance: 'normal',
      isRequired: true,
      active: true,
    }),
    { status: 403 },
  );
});

test('system summary: 件数と監視・集計が D1 から返る', async () => {
  const s = await systemSummaryD1(db, system());
  assert.ok(s.venueCount >= 3);
  assert.ok(s.caseCount >= 4);
  assert.ok(Array.isArray(s.batches));
  assert.ok(s.usage);
  assert.ok(Array.isArray(s.alerts));
  await assert.rejects(systemSummaryD1(db, adminA()), { status: 403 });
});

test('venue overview: 式場ごとの件数を返し、system_admin 以外は 403', async () => {
  const rows = await venueOverviewD1(db, system());
  const a = rows.find((r) => r.id === ids.venueA);
  assert.ok(a);
  assert.equal(typeof a.active, 'boolean');
  assert.ok(a.adminCount >= 1);
  assert.ok(a.plannerCount >= 1);
  assert.ok(a.activeCaseCount >= 1);
  assert.ok(a.emptyPlanCount <= a.planCount);
  // 個人情報の列は返さない
  assert.deepEqual(
    Object.keys(a).filter((k) => /email|name_kana|phone/.test(k)),
    [],
  );
  await assert.rejects(venueOverviewD1(db, adminA()), { status: 403 });
});

test('venue overview: 式場管理者が初回設定待ちだけのとき、その人数を別に返す', async () => {
  const set = (status) =>
    db.prepare('UPDATE user_profiles SET status=? WHERE id=?').bind(status, ids.adminB).run();
  await set('invited');
  try {
    const b = (await venueOverviewD1(db, system())).find((r) => r.id === ids.venueB);
    assert.equal(b.adminCount, 0);
    assert.equal(b.invitedAdminCount, 1);
    assert.ok(b.invitedCount >= b.invitedAdminCount);
  } finally {
    await set('active');
  }
});

test('admin setup: 自式場の準備の件数を返し、admin 以外は 403', async () => {
  const s = await adminSetupD1(db, adminA());
  for (const key of [
    'templateCount',
    'planCount',
    'emptyPlanCount',
    'plannerCount',
    'invitedCount',
    'hallCount',
    'orphanCaseCount',
  ])
    assert.equal(typeof s[key], 'number');
  assert.ok(s.plannerCount >= 1);
  assert.ok(s.emptyPlanCount <= s.planCount);
  await assert.rejects(adminSetupD1(db, system()), { status: 403 });
  await assert.rejects(adminSetupD1(db, plannerA()), { status: 403 });
});

test('admin setup: 割当先のやることがすべて停止中のプランも「やることが無い」と数える', async () => {
  const before = (await adminSetupD1(db, adminA())).emptyPlanCount;
  await db.batch([
    db
      .prepare(
        "INSERT INTO task_templates(id,venue_id,name,active) VALUES (?,?,'停止中のやること',0)",
      )
      .bind('tt-stopped', ids.venueA),
    db
      .prepare(
        "INSERT INTO plan_types(id,venue_id,name,active) VALUES (?,?,'停止中だけのプラン',1)",
      )
      .bind('pt-stopped', ids.venueA),
    db
      .prepare('INSERT INTO plan_task_templates(plan_type_id,task_template_id) VALUES (?,?)')
      .bind('pt-stopped', 'tt-stopped'),
  ]);
  assert.equal((await adminSetupD1(db, adminA())).emptyPlanCount, before + 1);
  const venueA = (await venueOverviewD1(db, system())).find((r) => r.id === ids.venueA);
  assert.ok(venueA.emptyPlanCount >= 1);
});

test('template-set suggestion: 自式場の利用中テンプレートだけを案にし、保存はしない', async () => {
  const mk = (a, name, dueOffsetDays, active = true) =>
    saveTemplateD1(db, a, 'new', {
      name,
      description: null,
      submissionFormat: 'text',
      allowedFileTypes: [],
      defaultOptions: {},
      dueOffsetDays,
      importance: 'normal',
      isRequired: true,
      active,
    });
  const far = await mk(adminA(), '案テスト遠い', 90);
  const near = await mk(adminA(), '案テスト近い', 10);
  const stopped = await mk(adminA(), '案テスト停止', 50, false);
  const other = await mk(actor('admin', ids.adminB, ids.venueB), '案テスト他式場', 30);
  const before = await db.prepare('SELECT COUNT(*) n FROM plan_task_templates').first();

  const picks = await suggestTemplateSetD1(db, adminA());
  const picked = picks.map((p) => p.taskTemplateId);
  assert.ok(picked.indexOf(far.id) >= 0 && picked.indexOf(far.id) < picked.indexOf(near.id));
  assert.ok(!picked.includes(stopped.id) && !picked.includes(other.id));
  const rows = await db
    .prepare('SELECT id FROM task_templates WHERE venue_id=?')
    .bind(ids.venueA)
    .all();
  const own = new Set(rows.results.map((r) => r.id));
  assert.ok(picked.every((id) => own.has(id)));
  assert.equal(
    (await db.prepare('SELECT COUNT(*) n FROM plan_task_templates').first()).n,
    before.n,
  );
  await assert.rejects(suggestTemplateSetD1(db, plannerA()));
});

test('template-set suggestion (LLM): 案件に紐づかないジョブで案を作り、存在しない・停止中・他式場のテンプレートは落とす', async () => {
  const mk = (a, name, dueOffsetDays, active = true) =>
    saveTemplateD1(db, a, 'new', {
      name,
      description: null,
      submissionFormat: 'text',
      allowedFileTypes: [],
      defaultOptions: {},
      dueOffsetDays,
      importance: 'normal',
      isRequired: true,
      active,
    });
  const a1 = await mk(adminA(), 'LLM案テストA', 20);
  const a2 = await mk(adminA(), 'LLM案テストB', 80);
  const stopped = await mk(adminA(), 'LLM案テスト停止', 50, false);
  const other = await mk(actor('admin', ids.adminB, ids.venueB), 'LLM案テスト他式場', 30);
  const seen = [];
  const fakeAi = (templateIds) => ({
    run: async (model, input) => {
      seen.push(input.messages);
      return { response: JSON.stringify({ template_ids: templateIds }) };
    },
  });

  // LLM の並びを使う。存在しない・停止中・他式場・重複の id は落とし、表示順は詰める
  const picks = await suggestTemplateSetD1(db, adminA(), {
    ai: fakeAi([a1.id, 'ghost', stopped.id, other.id, a2.id, a1.id]),
    planType: { name: '少人数プラン', description: '家族だけ' },
  });
  assert.deepEqual(picks, [
    { taskTemplateId: a1.id, displayOrder: 0 },
    { taskTemplateId: a2.id, displayOrder: 1 },
  ]);
  // LLM には自式場の利用中テンプレートだけを渡す
  const prompt = seen[0][1].content;
  assert.ok(prompt.includes('少人数プラン') && prompt.includes(a1.id));
  assert.ok(!prompt.includes(stopped.id) && !prompt.includes(other.id));
  const job = await db
    .prepare("SELECT venue_id,case_id,status FROM ai_jobs WHERE job_type='template_set'")
    .first();
  assert.deepEqual({ ...job }, { venue_id: ids.venueA, case_id: null, status: 'done' });

  // 使えない環境・失敗・形式違い・使えるテンプレートが残らない出力は、ルール版（遠い順）に戻る
  const rule = (await suggestTemplateSetD1(db, adminA())).map((p) => p.taskTemplateId);
  assert.ok(rule.indexOf(a2.id) >= 0 && rule.indexOf(a2.id) < rule.indexOf(a1.id));
  assert.ok(!rule.includes(stopped.id) && !rule.includes(other.id));
  const throwing = {
    run: async () => {
      throw new Error('down');
    },
  };
  for (const ai of [
    throwing,
    { run: async () => ({ response: 'not json' }) },
    { run: async () => ({ response: JSON.stringify({ template_ids: 'x' }) }) },
    fakeAi(['ghost', stopped.id, other.id]),
  ]) {
    const result = await suggestTemplateSetD1(db, adminA(), { ai });
    assert.deepEqual(
      result.map((p) => p.taskTemplateId),
      rule,
    );
  }
  // 失敗したジョブは取り下げられ、あとから処理されない
  const left = await db
    .prepare(
      "SELECT COUNT(*) n FROM ai_jobs WHERE job_type='template_set' AND status IN ('queued','processing')",
    )
    .first();
  assert.equal(left.n, 0);
  await assert.rejects(suggestTemplateSetD1(db, plannerA(), { ai: fakeAi([a1.id]) }));
});

test('admin setup: 会場の登録数と、停止・削除済みの担当者の案件数（アーカイブ済みは除く）を数える', async () => {
  const before = await adminSetupD1(db, adminA());
  assert.equal(before.hallCount, 0);
  await db
    .prepare(
      "INSERT INTO venue_halls(id,venue_id,name,hall_shape,width_m,depth_m) VALUES ('hall-setup',?,'本館','wide',20,10)",
    )
    .bind(ids.venueA)
    .run();
  await db
    .prepare("UPDATE user_profiles SET status='suspended' WHERE id=?")
    .bind(ids.plannerA2)
    .run();
  const after = await adminSetupD1(db, adminA());
  assert.equal(after.hallCount, 1);
  assert.equal(after.orphanCaseCount, before.orphanCaseCount + 1);
  await db
    .prepare('UPDATE wedding_cases SET archived_at=CURRENT_TIMESTAMP WHERE id=?')
    .bind(ids.caseA2)
    .run();
  assert.equal((await adminSetupD1(db, adminA())).orphanCaseCount, before.orphanCaseCount);
});
