import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { FAQ_NO_ANSWER_MESSAGE } from '../../src/lib/ai/faq.ts';
import { askFaq, createKnowledge, listKnowledge, updateKnowledge } from '../../src/lib/d1/faq.ts';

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

test('資料が1件も無い式場では、どんな質問にも答えず「担当者に確認します」側に倒す', async () => {
  const result = await askFaq(db, coupleA, ids.caseA, '駐車場は使えますか？');
  assert.equal(result.answer, null);
  assert.deepEqual(result.sources, []);
  assert.match(FAQ_NO_ANSWER_MESSAGE, /担当者に確認します/);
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
