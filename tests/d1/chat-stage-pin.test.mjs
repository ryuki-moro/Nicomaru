// チャットの参照に演出ピン（#418）: 付けられる範囲・権限・開く先・消されたピン、と case_message_refs を作り直す migration。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { listRefCandidates } from '../../src/lib/d1/chat-refs.ts';
import { listMessages, postMessage } from '../../src/lib/d1/messages.ts';
import { chatMessageSchema, chatRefQuerySchema } from '../../src/lib/validation.ts';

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
const plannerA = actor('planner', ids.plannerA);
const plannerB = actor('planner', ids.plannerB, ids.venueB);
const coupleA = actor('couple', ids.coupleA);
const coupleB = actor('couple', ids.coupleB, ids.venueB);
const code = (promise, expected) => assert.rejects(promise, (e) => e.code === expected);

const PIN_A = '10000000-0000-4000-8000-00000000a001';
const PIN_A2 = '10000000-0000-4000-8000-00000000a002';
const PIN_B = '10000000-0000-4000-8000-00000000b001';
const NOW = '2026-12-01T00:00:00.000Z';
const insertPin = (id, caseId, kind, label, order) =>
  db
    .prepare(
      `INSERT INTO stage_pins(id,case_id,kind,label,x,y,sort_order,created_at,updated_at) VALUES (?,?,?,?,0.5,0.2,?,?,?)`,
    )
    .bind(id, caseId, kind, label, order, NOW, NOW);
const pinRef = (id) => ({ type: 'stage_pin', id });
const lastMessage = async (user) =>
  (await listMessages(db, user, ids.caseA, { limit: 50 })).items.at(-1);

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of files) await apply(db, file);
  await seedAppFixtures(db, encryptPii);
  await db.batch([
    db
      .prepare(
        `INSERT INTO stage_plans(case_id,status,version,created_at,updated_at) VALUES (?,'submitted',2,?,?)`,
      )
      .bind(ids.caseA, NOW, NOW),
    insertPin(PIN_A, ids.caseA, 'screen', 'プロフィール映像', 0),
    insertPin(PIN_A2, ids.caseA, 'flowers', '高砂の装花', 1),
    insertPin(PIN_B, ids.caseB, 'flowers', '別の案件の装花', 0),
  ]);
});

after(async () => platform?.dispose());

test('送信の入力で stage_pin を受け付ける', () => {
  assert.equal(chatRefQuerySchema.parse({ type: 'stage_pin' }).type, 'stage_pin');
  const parsed = chatMessageSchema.parse({ body: '', refs: [pinRef(PIN_A)] });
  assert.deepEqual(parsed.refs, [pinRef(PIN_A)]);
});

test('添付の候補には同じ案件のピンだけが出る', async () => {
  const items = await listRefCandidates(db, coupleA, ids.caseA, 'stage_pin', '');
  assert.deepEqual(
    items.map((i) => [i.id, i.title, i.status]),
    [
      [PIN_A, 'スクリーン・映像「プロフィール映像」', 'submitted'],
      [PIN_A2, '装花「高砂の装花」', 'submitted'],
    ],
  );
  assert.deepEqual(
    (await listRefCandidates(db, plannerA, ids.caseA, 'stage_pin', '装花')).map((i) => i.id),
    [PIN_A2],
  );
  await code(listRefCandidates(db, plannerB, ids.caseA, 'stage_pin', ''), 'NOT_FOUND');
});

test('ピンを付けて送ると、新郎新婦は「演出」、スタッフは案件詳細の「演出」へ、そのピンを指して開く', async () => {
  const sent = await postMessage(db, coupleA, ids.caseA, 'スクリーンの位置を相談したいです', [
    pinRef(PIN_A),
  ]);
  assert.deepEqual(sent.refs, [
    {
      type: 'stage_pin',
      id: PIN_A,
      title: sent.refs[0].title,
      href: `/mypage/stage?pin=${PIN_A}`,
      status: 'submitted',
    },
  ]);
  assert.equal(sent.refs[0].title, 'スクリーン・映像「プロフィール映像」');
  const seen = await lastMessage(plannerA);
  assert.equal(seen.id, sent.id);
  assert.equal(seen.refs[0].href, `/cases/${ids.caseA}?pin=${PIN_A}#stage`);
  // ほかの参照と混ぜても付けられる
  const mixed = await postMessage(db, plannerA, ids.caseA, '', [
    pinRef(PIN_A2),
    { type: 'seating', id: ids.caseA },
  ]);
  assert.deepEqual(
    mixed.refs.map((r) => r.type),
    ['stage_pin', 'seating'],
  );
});

test('別の案件のピン・存在しないピン・権限の無い案件へは付けられない', async () => {
  const before = (await db.prepare('SELECT COUNT(*) AS n FROM case_messages').first()).n;
  await code(postMessage(db, coupleA, ids.caseA, '別案件', [pinRef(PIN_B)]), 'NOT_FOUND');
  await code(
    postMessage(db, coupleA, ids.caseA, 'ない', [pinRef('10000000-0000-4000-8000-000000000000')]),
    'NOT_FOUND',
  );
  await code(postMessage(db, plannerB, ids.caseA, '他式場', [pinRef(PIN_A)]), 'NOT_FOUND');
  await code(postMessage(db, coupleB, ids.caseA, '他の新郎新婦', [pinRef(PIN_A)]), 'NOT_FOUND');
  // 自分の案件へ、よその案件のピンを付けることもできない
  await code(postMessage(db, coupleB, ids.caseB, '', [pinRef(PIN_A)]), 'NOT_FOUND');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM case_messages').first()).n, before);
});

test('消されたピンへの参照は残り、題名もリンクも出さない（画面では「削除された演出ピン」）', async () => {
  const sent = await postMessage(db, coupleA, ids.caseA, '装花について', [pinRef(PIN_A2)]);
  await db.prepare('DELETE FROM stage_pins WHERE id=?').bind(PIN_A2).run();
  for (const user of [coupleA, plannerA]) {
    const items = (await listMessages(db, user, ids.caseA, { limit: 50 })).items;
    const view = items.find((m) => m.id === sent.id);
    assert.deepEqual(view.refs, [
      { type: 'stage_pin', id: PIN_A2, title: null, href: null, status: null },
    ]);
    assert.equal(view.body, '装花について');
  }
});

test('0037 の作り直しで、既存のメッセージと参照が消えず、stage_pin を入れられるようになる', async () => {
  const p = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  const d = p.env.DB;
  try {
    for (const f of files.filter((f) => f < '0037')) await apply(d, f);
    await seedAppFixtures(d, encryptPii);
    await d.batch([
      d
        .prepare(
          "INSERT INTO case_messages(id,case_id,sender_user_id,body_enc,created_at) VALUES ('m1',?,?,'enc','2026-12-01T00:00:00.000Z')",
        )
        .bind(ids.caseA, ids.coupleA),
      d
        .prepare(
          "INSERT INTO case_messages(id,case_id,kind,event_type,actor_user_id,created_at,dedupe_key) VALUES ('m2',?,'system','stage_submitted',?,'2026-12-01T00:00:01.000Z','k1')",
        )
        .bind(ids.caseA, ids.coupleA),
      d
        .prepare(
          "INSERT INTO case_message_refs(message_id,position,ref_type,ref_id) VALUES ('m1',0,'task','task-caseA'),('m1',1,'guest','g1'),('m2',0,'seating',?)",
        )
        .bind(ids.caseA),
      d.prepare("UPDATE case_tasks SET source_message_id='m1' WHERE id='task-caseA'"),
    ]);
    // 作り直す前は stage_pin を入れられない
    await assert.rejects(
      d
        .prepare(
          "INSERT INTO case_message_refs(message_id,position,ref_type,ref_id) VALUES ('m2',1,'stage_pin','x')",
        )
        .run(),
    );
    const refsBefore = (
      await d.prepare('SELECT * FROM case_message_refs ORDER BY message_id,position').all()
    ).results;
    await apply(
      d,
      files.find((f) => f.startsWith('0037')),
    );
    assert.deepEqual(
      (await d.prepare('SELECT * FROM case_message_refs ORDER BY message_id,position').all())
        .results,
      refsBefore,
    );
    assert.deepEqual(
      (await d.prepare('SELECT id,kind,event_type,body_enc FROM case_messages ORDER BY id').all())
        .results,
      [
        { id: 'm1', kind: 'user', event_type: null, body_enc: 'enc' },
        { id: 'm2', kind: 'system', event_type: 'stage_submitted', body_enc: null },
      ],
    );
    assert.equal(
      (await d.prepare("SELECT source_message_id FROM case_tasks WHERE id='task-caseA'").first())
        .source_message_id,
      'm1',
    );
    await d
      .prepare(
        "INSERT INTO case_message_refs(message_id,position,ref_type,ref_id) VALUES ('m2',1,'stage_pin','x')",
      )
      .run();
    // 知らない種類・範囲外の位置は今までどおり断る
    await assert.rejects(
      d
        .prepare(
          "INSERT INTO case_message_refs(message_id,position,ref_type,ref_id) VALUES ('m2',2,'photo','x')",
        )
        .run(),
    );
    await assert.rejects(
      d
        .prepare(
          "INSERT INTO case_message_refs(message_id,position,ref_type,ref_id) VALUES ('m2',3,'task','x')",
        )
        .run(),
    );
    // 外部キーは新しい表から case_messages へつながっている（メッセージを消すと参照も消える）
    await d.prepare("DELETE FROM case_messages WHERE id='m1'").run();
    assert.deepEqual(
      (
        await d
          .prepare('SELECT message_id,ref_type FROM case_message_refs ORDER BY message_id,position')
          .all()
      ).results,
      [
        { message_id: 'm2', ref_type: 'seating' },
        { message_id: 'm2', ref_type: 'stage_pin' },
      ],
    );
  } finally {
    await p.dispose();
  }
});
