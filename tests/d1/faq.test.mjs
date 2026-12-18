import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { FAQ_NO_ANSWER_MESSAGE } from '../../src/lib/ai/faq.ts';
import {
  askFaq,
  createKnowledge,
  handoffFaqToChat,
  listKnowledge,
  updateKnowledge,
} from '../../src/lib/d1/faq.ts';
import { listMessages } from '../../src/lib/d1/messages.ts';

// Issue #326: FAQ一次回答。資料に根拠が無い質問には答えないことを確かめる
let platform, db;
const user = (name, role, venueId) => ({ id: ids[name], role, venueId });
const adminA = user('adminA', 'admin', ids.venueA);
const adminB = user('adminB', 'admin', ids.venueB);
const coupleA = user('coupleA', 'couple', ids.venueA);
const plannerB = user('plannerB', 'planner', ids.venueB);

before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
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
  await seedAppFixtures(db, encryptPii);
});
after(async () => platform?.dispose());

const parking = {
  title: '駐車場のご案内',
  body: '駐車場は80台分あり、挙式当日は無料でご利用いただけます。',
};

test('資料が1件も無い式場では、どんな質問にも答えない', async () => {
  const result = await askFaq(db, coupleA, ids.caseA, '駐車場は使えますか？');
  assert.equal(result.answer, null);
  assert.deepEqual(result.sources, []);
});

test('資料があれば、本文と出典つきで答える', async () => {
  const id = await createKnowledge(db, adminA, parking);
  const result = await askFaq(db, coupleA, ids.caseA, '駐車場は使えますか？');
  assert.equal(result.answer, parking.body);
  assert.deepEqual(result.sources, [{ title: parking.title, knowledgeId: id }]);
});

test('資料に根拠が無い質問には答えない（無関係・語の偶然の重なり・語が取れない質問）', async () => {
  for (const question of [
    'ドレスの持ち込み料はいくらですか？',
    '二次会の会場を紹介してもらえますか',
    '車椅子の方の席は用意できますか', // 「車」だけが重なる
    '駐車場は予約できますか', // 話題（駐車場）だけ重なり、尋ねている事項（予約）の根拠が無い
    'おふろはありますか', // ひらがなのみ: 検索語が取れない
    '？？？',
  ]) {
    const result = await askFaq(db, coupleA, ids.caseA, question);
    assert.equal(result.answer, null, question);
    assert.deepEqual(result.sources, [], question);
  }
});

test('他式場の資料では答えない／他式場の案件には質問できない', async () => {
  assert.equal((await listKnowledge(db, adminB)).length, 0);
  await createKnowledge(db, adminB, {
    title: 'ドレスの持ち込み',
    body: 'ドレスの持ち込み料は30,000円です。',
  });
  const result = await askFaq(db, coupleA, ids.caseA, 'ドレスの持ち込み料はいくらですか？');
  assert.equal(result.answer, null);
  await assert.rejects(askFaq(db, plannerB, ids.caseA, '駐車場は使えますか？'), {
    code: 'NOT_FOUND',
  });
});

test('無効化した資料は根拠にしない。他式場の admin は資料を変更できない', async () => {
  const [item] = await listKnowledge(db, adminA);
  await assert.rejects(updateKnowledge(db, adminB, item.id, { active: false }), {
    code: 'NOT_FOUND',
  });
  assert.ok((await askFaq(db, coupleA, ids.caseA, '駐車場は使えますか？')).answer);
  await updateKnowledge(db, adminA, item.id, { active: false });
  assert.equal((await askFaq(db, coupleA, ids.caseA, '駐車場は使えますか？')).answer, null);
});

// Issue #874: 答えが無かった質問を、新郎新婦がその場で案件チャットへ送る
test('答えが無い文言は「担当者に確認します」と言わない（送るまでは何も届かないため）', () => {
  assert.doesNotMatch(FAQ_NO_ANSWER_MESSAGE, /担当者に確認します/);
});

test('答えが無かった質問を、元の文面のまま引き継ぎの印つきで案件チャットへ送る', async () => {
  const question = '花火の打ち上げはできますか？';
  const sent = await handoffFaqToChat(db, coupleA, ids.caseA, question);
  assert.equal(sent.body, question);
  assert.equal(sent.aiHandoff, true);
  const plannerA = user('plannerA', 'planner', ids.venueA);
  const items = (await listMessages(db, plannerA, ids.caseA, { limit: 50 })).items;
  assert.ok(items.some((m) => m.id === sent.id && m.body === question && m.aiHandoff));
});

test('資料に答えがある質問・planner からの送信・他案件への送信は受け付けない', async () => {
  const id = await createKnowledge(db, adminA, {
    title: '控室のご案内',
    body: '親族の控室は挙式の2時間前からご利用いただけます。',
  });
  await assert.rejects(handoffFaqToChat(db, coupleA, ids.caseA, '親族の控室は使えますか？'), {
    code: 'VALIDATION_ERROR',
  });
  await updateKnowledge(db, adminA, id, { active: false });
  const plannerA = user('plannerA', 'planner', ids.venueA);
  await assert.rejects(handoffFaqToChat(db, plannerA, ids.caseA, '花火はできますか？'), {
    code: 'NOT_FOUND',
  });
  await assert.rejects(handoffFaqToChat(db, coupleA, ids.caseB, '花火はできますか？'), {
    code: 'NOT_FOUND',
  });
});
