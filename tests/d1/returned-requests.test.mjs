// ホームの「次にやること」に出す、差し戻し中の席次・演出の読み取り。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { loadReturnedRequests } from '../../src/lib/d1/returned-requests.ts';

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
const coupleA = {
  id: ids.coupleA,
  role: 'couple',
  venueId: ids.venueA,
  authUserId: ids.coupleA,
  displayName: '検証',
  email: 'test@example.test',
};
const coupleB = { ...coupleA, id: ids.coupleB, venueId: ids.venueB, authUserId: ids.coupleB };
const at = '2026-01-01T00:00:00.000Z';
const setStatus = (table, status, feedback = null) =>
  db
    .prepare(
      `INSERT INTO ${table}(case_id,status,version,feedback,created_at,updated_at) VALUES (?,?,1,?,?,?)
       ON CONFLICT(case_id) DO UPDATE SET status=excluded.status, feedback=excluded.feedback`,
    )
    .bind(ids.caseA, status, feedback, at, at)
    .run();

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of files) await apply(db, file);
  await seedAppFixtures(db, encryptPii);
});

after(async () => platform?.dispose());

test('差し戻しが無ければ空', async () => {
  assert.deepEqual(await loadReturnedRequests(db, coupleA, ids.caseA), []);
  await setStatus('seating_charts', 'submitted');
  await setStatus('stage_plans', 'approved');
  assert.deepEqual(await loadReturnedRequests(db, coupleA, ids.caseA), []);
});

test('差し戻し中の席次・演出を、各画面へのリンクつきで返す', async () => {
  await setStatus('seating_charts', 'returned', '  卓を2つ増やしてください ');
  assert.deepEqual(await loadReturnedRequests(db, coupleA, ids.caseA), [
    {
      kind: 'seating',
      title: '席次の修正をお願いします',
      feedback: '卓を2つ増やしてください',
      href: '/mypage/seating',
    },
  ]);
  await setStatus('stage_plans', 'returned');
  assert.deepEqual(
    (await loadReturnedRequests(db, coupleA, ids.caseA)).map((r) => [r.kind, r.feedback, r.href]),
    [
      ['seating', '卓を2つ増やしてください', '/mypage/seating'],
      ['stage', null, '/mypage/stage'],
    ],
  );
});

test('見えない案件は読めない', async () => {
  await assert.rejects(loadReturnedRequests(db, coupleB, ids.caseA), (e) => e.code === 'NOT_FOUND');
});
