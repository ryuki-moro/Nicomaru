import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { encryptPii } from '../../src/lib/crypto.ts';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { listChatThreads } from '../../src/lib/d1/messages.ts';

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
const uuid = (n) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const iso = (ms) => new Date(ms).toISOString();
const t = Date.parse('2026-12-01T00:00:00.000Z');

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
  const insert = (n, caseId, sender, at, body) =>
    db
      .prepare(
        'INSERT INTO case_messages(id,case_id,sender_user_id,body_enc,created_at) VALUES (?,?,?,?,?)',
      )
      .bind(uuid(n), caseId, sender, encryptPii(body), iso(at));
  await db.batch([
    insert(1, ids.caseA, ids.plannerA, t, '担当からの連絡'),
    insert(2, ids.caseA, ids.coupleA, t + 1000, '新婦からの返信'),
    // 取り消し済みの発言は「最後の発言」に出さない
    insert(3, ids.caseA, ids.coupleA, t + 2000, '取り消した発言'),
    db
      .prepare('UPDATE case_messages SET body_enc=NULL,deleted_at=? WHERE id=?')
      .bind(iso(t + 3000), uuid(3)),
    // 自動のお知らせ行も「最後の発言」に出さない
    db
      .prepare(
        "INSERT INTO case_messages(id,case_id,kind,event_type,created_at) VALUES (?,?,'system','task_submitted',?)",
      )
      .bind(uuid(4), ids.caseA, iso(t + 4000)),
    insert(5, ids.caseA2, ids.plannerA2, t + 5000, '別担当の案件'),
    insert(6, ids.caseB, ids.plannerB, t + 6000, '別式場の案件'),
  ]);
});
after(async () => {
  await platform?.dispose();
});

test('担当者には担当案件だけが、最後の発言と未読数つきで出る', async () => {
  const threads = await listChatThreads(db, actor('planner', ids.plannerA));
  assert.equal(threads.length, 1);
  const [thread] = threads;
  assert.equal(thread.caseId, ids.caseA);
  assert.equal(thread.caseCode, 'A-001');
  assert.equal(thread.coupleName, 'A-001 太郎・A-001 花子');
  assert.equal(thread.last?.body, '新婦からの返信');
  assert.equal(thread.last?.senderName, 'coupleA');
  assert.equal(thread.last?.createdAt, iso(t + 1000));
  assert.equal(thread.unread, 1);
});

test('管理者は自式場の案件を最新の発言順に見て、アーカイブ済みは出ない', async () => {
  const admin = actor('admin', ids.adminA);
  assert.deepEqual(
    (await listChatThreads(db, admin)).map((r) => r.caseId),
    [ids.caseA2, ids.caseA],
  );
  await db
    .prepare('UPDATE wedding_cases SET archived_at=? WHERE id=?')
    .bind(iso(t), ids.caseA2)
    .run();
  assert.deepEqual(
    (await listChatThreads(db, admin)).map((r) => r.caseId),
    [ids.caseA],
  );
});

test('発言の無い案件は最後の発言なしで後ろに並ぶ', async () => {
  await db.prepare('UPDATE wedding_cases SET archived_at=NULL WHERE id=?').bind(ids.caseA2).run();
  await db.prepare('DELETE FROM case_messages WHERE case_id=?').bind(ids.caseA2).run();
  const threads = await listChatThreads(db, actor('admin', ids.adminA));
  assert.deepEqual(
    threads.map((r) => [r.caseId, r.last]),
    [
      [ids.caseA, threads[0].last],
      [ids.caseA2, null],
    ],
  );
  assert.equal(threads[1].unread, 0);
});
