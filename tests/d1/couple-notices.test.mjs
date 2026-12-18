import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { encryptPii } from '../../src/lib/crypto.ts';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { addTask } from '../../src/lib/d1/tasks.ts';
import { assignTasks } from '../../src/lib/d1/onboarding.ts';
import { createTaskFromMessage } from '../../src/lib/d1/message-tasks.ts';
import { postMessage } from '../../src/lib/d1/messages.ts';
import { saveSeatingLayout, setSeatingLayoutOffered } from '../../src/lib/d1/seating.ts';

let platform;
let db;
const actor = (role, id, venueId = ids.venueA) => ({
  id,
  role,
  venueId,
  authUserId: id,
  displayName: '担当',
  email: `${role}@example.test`,
});
const planner = actor('planner', ids.plannerA);
const bride = actor('couple', ids.coupleA);
const taskInput = (title) => ({
  title,
  submissionFormat: 'text',
  allowedFileTypes: [],
  options: {},
  importance: 'normal',
  isRequired: true,
  dueDate: '2027-05-20',
});
const notices = async (type) =>
  (
    await db
      .prepare(
        'SELECT title,body,link_path,channel,status,read_at FROM notifications WHERE case_id=? AND recipient_user_id=? AND notification_type=? ORDER BY created_at',
      )
      .bind(ids.caseA, ids.coupleA, type)
      .all()
  ).results;
const clear = () => db.prepare('DELETE FROM notifications').run();

before(async () => {
  process.env.NICOMARU_DB = 'd1-local';
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  const files = (await readdir('cloudflare/migrations')).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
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

test('個別に追加したやることを新郎新婦のお知らせに届け、押すとそのやることが開く', async () => {
  await clear();
  const { id } = await addTask(db, planner, ids.caseA, taskInput('衣装の採寸'));
  const [row, ...rest] = await notices('task_added');
  assert.equal(rest.length, 0);
  assert.equal(row.link_path, `/mypage/tasks/${id}`);
  assert.equal(row.channel, 'in_app');
  assert.equal(row.status, 'sent');
  assert.equal(row.read_at, null);
  assert.match(row.body, /衣装の採寸/);
});

test('チャットから作ったやることも届く', async () => {
  await clear();
  const source = await postMessage(db, bride, ids.caseA, '引き出物を相談したいです');
  const { id } = await createTaskFromMessage(db, planner, source.id, taskInput('引き出物の相談'));
  const rows = await notices('task_added');
  assert.deepEqual(
    rows.map((r) => r.link_path),
    [`/mypage/tasks/${id}`],
  );
});

test('テンプレートからまとめて配ったときは1回につき1件で、やること一覧が開く', async () => {
  await clear();
  const plan = await db
    .prepare('SELECT templates_json FROM plan_types WHERE id=?')
    .bind(ids.planA)
    .first();
  const templates = JSON.parse(plan.templates_json);
  const extra = (n) => ({
    ...templates[0],
    taskTemplateId: `00000000-0000-4000-8000-0000000008${n}`,
    title: `追加の宿題${n}`,
  });
  await db
    .prepare('UPDATE plan_types SET templates_json=? WHERE id=?')
    .bind(JSON.stringify([...templates, extra(71), extra(72)]), ids.planA)
    .run();
  assert.equal((await assignTasks(db, planner, ids.caseA)).added, 2);
  const rows = await notices('task_added');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].link_path, '/mypage/tasks');
  assert.match(rows[0].title, /2件/);

  // 配るものが無いときは知らせない
  await clear();
  assert.equal((await assignTasks(db, planner, ids.caseA)).added, 0);
  assert.equal((await notices('task_added')).length, 0);
});

test('席次を新郎新婦に送ると届いて席次画面が開き、送り直しでは重ねない', async () => {
  await clear();
  const layout = await saveSeatingLayout(db, planner, ids.caseA, null, {
    name: '送る配置',
    hallShape: 'tall',
    tables: [{ name: '1卓', capacity: 8, shape: 'round', x: 0.5, y: 0.5, allowedTags: [] }],
  });
  await setSeatingLayoutOffered(db, planner, layout, true);
  await setSeatingLayoutOffered(db, planner, layout, true);
  const rows = await notices('seating_offered');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].link_path, '/mypage/seating');

  // 取り下げでは知らせない
  await setSeatingLayoutOffered(db, planner, layout, false);
  assert.equal((await notices('seating_offered')).length, 1);
});

test('通知を作れなくても、やることの追加は成功する', async () => {
  await db.prepare('ALTER TABLE notifications RENAME TO notifications_off').run();
  try {
    const { id } = await addTask(db, planner, ids.caseA, taskInput('通知なしでも作る'));
    assert.ok(await db.prepare('SELECT 1 AS ok FROM case_tasks WHERE id=?').bind(id).first());
  } finally {
    await db.prepare('ALTER TABLE notifications_off RENAME TO notifications').run();
  }
});
