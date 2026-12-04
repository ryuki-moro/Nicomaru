import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { verifyPassword } from 'better-auth/crypto';
import { getPlatformProxy } from 'wrangler';
import { encryptPii } from '../../src/lib/crypto.ts';
import { seedDemoFixtures } from '../../scripts/d1-demo-fixtures.mjs';
import {
  DEMO_ADMIN,
  DEMO_CASES,
  DEMO_PLANNER,
  DEMO_SYSTEM_ADMIN,
} from '../../scripts/demo/scenario.ts';
import { listVenueHalls, loadCaseHallSize } from '../../src/lib/d1/halls.ts';
import { listMessages, unreadCounts } from '../../src/lib/d1/messages.ts';
import { loadCaseTour, panoramaImage } from '../../src/lib/d1/panoramas.ts';
import { loadStagePlan, reviewStagePlan } from '../../src/lib/d1/stage.ts';

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const PLANNER_ID = '41111111-1111-4111-8111-111111111111';
const caseId = (key) =>
  `51111111-0000-4000-8000-${String(DEMO_CASES.findIndex((c) => c.key === key) + 1).padStart(12, '0')}`;
const actor = (role, id) => ({
  id,
  role,
  venueId: VENUE_ID,
  authUserId: id,
  displayName: '検証',
  email: 'test@example.test',
});

let platform;
before(async () => {
  process.env.NICOMARU_DB = 'd1-local';
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  const db = platform.env.DB;
  for (const file of (await readdir('cloudflare/migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
    await db.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  await seedDemoFixtures(db, encryptPii, 'demo-password', platform.env.FILES);
});
after(async () => {
  await platform?.dispose();
});

test('デモのチャット: 主役の案件に会話が入り、本文は復号でき、担当者の最後の1通だけが新郎新婦の未読になる', async () => {
  const db = platform.env.DB;
  const id = caseId('demo-02');
  const expected = DEMO_CASES.find((c) => c.key === 'demo-02').messages;
  const { results } = await db
    .prepare('SELECT body_enc FROM case_messages WHERE case_id=?')
    .bind(id)
    .all();
  assert.equal(results.length, expected.length);
  assert.ok(
    results.every((r) => !expected.some((m) => r.body_enc.includes(m.body))),
    '平文で保存されている',
  );

  const planner = actor('planner', PLANNER_ID);
  const { items } = await listMessages(db, planner, id, { limit: 50 });
  assert.deepEqual(
    items.map((m) => m.body),
    expected.map((m) => m.body),
  );
  const couple = actor('couple', items.find((m) => m.senderSide === 'couple').senderUserId);
  assert.equal((await unreadCounts(db, couple, [id]))[id], 1);
  assert.equal((await unreadCounts(db, planner, [id]))[id], 0);
});

test('デモのアカウント: 4役割が作られ、同じパスワードで認証できる（システム管理者は式場なし）', async () => {
  const db = platform.env.DB;
  const rows = [
    [DEMO_SYSTEM_ADMIN.email, 'system_admin', null],
    [DEMO_ADMIN.email, 'admin', VENUE_ID],
    [DEMO_PLANNER.email, 'planner', VENUE_ID],
  ];
  const couple = await db
    .prepare(
      'SELECT u.email FROM "user" u JOIN user_profiles p ON p.id=u.id WHERE p.role=\'couple\' LIMIT 1',
    )
    .first();
  rows.push([couple.email, 'couple', VENUE_ID]);
  for (const [email, role, venueId] of rows) {
    const found = await db
      .prepare(
        'SELECT p.role, p.venue_id, a.password FROM "user" u JOIN user_profiles p ON p.id=u.id JOIN account a ON a.userId=u.id WHERE u.email=?',
      )
      .bind(email)
      .first();
    assert.equal(found.role, role, email);
    assert.equal(found.venue_id, venueId, email);
    assert.ok(await verifyPassword({ hash: found.password, password: 'demo-password' }), email);
  }
});

test('デモの会場: 実寸つきの会場があり、案件の一部（主役の案件を含む）に会場が設定されている', async () => {
  const db = platform.env.DB;
  const planner = actor('planner', PLANNER_ID);
  const { halls } = await listVenueHalls(db, planner, VENUE_ID);
  assert.ok(halls.length >= 2);
  assert.ok(halls.every((h) => h.widthM > 0 && h.depthM > 0));
  const sizes = await Promise.all(
    DEMO_CASES.map((c) => loadCaseHallSize(db, planner, caseId(c.key))),
  );
  assert.ok(
    sizes.some((s) => s === null),
    '会場が未設定の案件も残す',
  );
  assert.notEqual(sizes[DEMO_CASES.findIndex((c) => c.key === 'demo-02')], null);
});

test('デモの360度写真: 主役の案件の会場に #413 の地点とつながりがあり、新郎新婦が写真を見られる', async () => {
  const db = platform.env.DB;
  const coupleId = '61111111-0000-4000-8000-000000000002';
  const couple = actor('couple', coupleId);
  const tour = await loadCaseTour(db, couple, caseId('demo-02'));
  // #413 の3DCGの会場（6地点）。向きのずれは度からラジアンにして入れる
  assert.equal(tour.hall.name, 'ホール・ミナモ');
  assert.equal(tour.hall.takasagoY, 0.12);
  assert.equal(tour.panoramas.length, 6);
  // 照明の切り替え（#419）: 6地点すべてに通常と披露宴照明がある
  for (const p of tour.panoramas)
    assert.deepEqual(
      p.photos.map((f) => f.variant),
      ['normal', 'reception'],
    );
  assert.ok(tour.panoramas.some((p) => Math.abs(p.yawOffset - Math.PI) < 1e-9));
  assert.ok(tour.links.length >= 3, '全地点を行き来できる');
  const response = await panoramaImage(
    db,
    platform.env.FILES,
    { id: coupleId, role: 'couple' },
    tour.hall.id,
    tour.panoramas[0].id,
    'reception',
  );
  assert.equal(response.status, 200);
  // 会場の無い案件には出さない
  assert.equal(await loadCaseTour(db, actor('planner', PLANNER_ID), caseId('demo-05')), null);
});

test('デモの演出ピン: ホール・ミナモの案件に提出済み1件・確定1件があり、プランナーが確定できる', async () => {
  const db = platform.env.DB;
  const planner = actor('planner', PLANNER_ID);
  const [submitted, approved] = await Promise.all([
    loadStagePlan(db, planner, caseId('demo-02')),
    loadStagePlan(db, planner, caseId(DEMO_CASES[2].key)),
  ]);
  assert.equal(submitted.status, 'submitted');
  assert.equal(approved.status, 'approved');
  for (const plan of [submitted, approved]) {
    assert.ok(plan.pins.some((p) => p.kind === 'route' && p.path.length >= 2));
    assert.ok(plan.pins.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1));
  }
  const hall = await loadCaseTour(db, planner, caseId(DEMO_CASES[2].key));
  assert.equal(hall.hall.name, 'ホール・ミナモ');
  // デモでも本番と同じ関数で確定できる（版・状態が本番の形で入っている）
  const result = await reviewStagePlan(db, planner, caseId('demo-02'), {
    decision: 'approved',
    feedback: null,
    version: submitted.version,
  });
  assert.equal(result.version, submitted.version + 1);
});
