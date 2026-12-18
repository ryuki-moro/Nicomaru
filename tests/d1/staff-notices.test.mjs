import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { encryptPii } from '../../src/lib/crypto.ts';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { addTask, submitTask } from '../../src/lib/d1/tasks.ts';
import { markRead, postMessage } from '../../src/lib/d1/messages.ts';
import { notifyPlanner } from '../../src/lib/d1/staff-notices.ts';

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
      .bind(ids.caseA, ids.plannerA, type)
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

const chatLink = `/cases/${ids.caseA}/chat`;
const notifyChat = () => notifyPlanner(db, ids.caseA, ids.coupleA, 'couple_message', chatLink);

test('新郎新婦のチャットは担当プランナーに1件届き、未読のうちは連投しても増えない', async () => {
  await clear();
  await notifyChat();
  await notifyChat();
  const rows = await notices('couple_message');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].link_path, chatLink);
  assert.equal(rows[0].channel, 'in_app');
  assert.equal(rows[0].status, 'sent');
  assert.match(rows[0].body, /A-001 花子さま/);
  // 新郎新婦本人や他の人には作らない
  const others = await db
    .prepare('SELECT count(*) AS n FROM notifications WHERE recipient_user_id<>?')
    .bind(ids.plannerA)
    .first();
  assert.equal(others.n, 0);
});

test('プランナーがチャットを読むとお知らせも既読になり、次の投稿でまた届く', async () => {
  await clear();
  await notifyChat();
  const message = await postMessage(db, bride, ids.caseA, '席次の相談です');
  await markRead(db, planner, ids.caseA, message.cursor);
  assert.notEqual((await notices('couple_message'))[0].read_at, null);
  await notifyChat();
  const rows = await notices('couple_message');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].read_at, null);
});

test('担当プランナー自身や、案件の新郎新婦でない人の操作では知らせない', async () => {
  await clear();
  await notifyPlanner(db, ids.caseA, ids.plannerA, 'couple_message', chatLink);
  await notifyPlanner(db, ids.caseA, ids.plannerA2, 'couple_message', chatLink);
  assert.equal((await notices('couple_message')).length, 0);
});

test('やることの提出・再提出で担当プランナーに届き、押すと提出物の確認画面が開く。一時保存では届かない', async () => {
  await clear();
  const { id } = await addTask(db, planner, ids.caseA, taskInput('衣装の採寸'));
  const answer = (textValue) => ({ submissionType: 'text', textValue });
  await submitTask(db, bride, id, { ...answer('下書き'), draft: true });
  assert.equal((await notices('task_submitted')).length, 0);
  const first = await submitTask(db, bride, id, answer('最初の回答'));
  const again = await submitTask(db, bride, id, answer('直した回答'));
  const rows = await notices('task_submitted');
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((r) => r.link_path),
    [`/submissions/${first.id}`, `/submissions/${again.id}`],
  );
  assert.match(rows[0].title, /衣装の採寸/);
  assert.equal(rows[0].read_at, null);
});

test('お知らせを作れなくても、提出は成功する', async () => {
  const { id } = await addTask(db, planner, ids.caseA, taskInput('通知なしでも出す'));
  await db.prepare('ALTER TABLE notifications RENAME TO notifications_off').run();
  try {
    const saved = await submitTask(db, bride, id, { submissionType: 'text', textValue: '回答' });
    assert.equal(saved.reviewStatus, 'submitted');
    await notifyChat(); // 投げない
  } finally {
    await db.prepare('ALTER TABLE notifications_off RENAME TO notifications').run();
  }
});
