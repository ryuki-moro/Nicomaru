import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { AI_CONVERSATION_NO_ANSWER } from '../../src/lib/ai/conversationAnswer.ts';
import { createConversation, getConversation } from '../../src/lib/d1/ai-conversations.ts';
import { askConversation } from '../../src/lib/d1/ai-conversations.ts';
import { createKnowledge } from '../../src/lib/d1/faq.ts';

// Issue #812: 履歴と式場資料からAIの回答を作る。Workers AI は差し替えて、回答・無回答・停止を確かめる
let platform, db, conversation;
const user = (name, role, venueId) => ({ id: ids[name], role, venueId });
const adminA = user('adminA', 'admin', ids.venueA);
const adminB = user('adminB', 'admin', ids.venueB);
const coupleA = user('coupleA', 'couple', ids.venueA);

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
  parkingId = await createKnowledge(db, adminA, {
    title: '駐車場のご案内',
    body: '駐車場は80台分あり、挙式当日は無料でご利用いただけます。',
  });
  await createKnowledge(db, adminB, {
    title: '他式場の控室',
    body: '控室は新婦様用に2部屋ご用意しています。',
  });
  conversation = await createConversation(db, coupleA, ids.caseA);
});
after(async () => platform?.dispose());

let parkingId;
/** Workers AI の差し替え。呼ばれた入力を記録し、与えた回答を返す。 */
const fakeAi = (output) => {
  const calls = [];
  return {
    calls,
    run: async (_model, input) => {
      calls.push(input);
      return { response: JSON.stringify(output) };
    },
  };
};
const messages = async () => (await getConversation(db, coupleA, conversation.id)).messages;

test('資料に根拠があれば履歴と資料を渡して回答し、質問と回答を保存する', async () => {
  const ai = fakeAi({
    answer: '駐車場は80台分あり、挙式当日は無料です。',
    sources: [{ kind: 'knowledge', id: parkingId }],
  });
  const result = await askConversation(db, ai, coupleA, conversation.id, '駐車場は使えますか？');
  assert.equal(result.status, 'answered');
  assert.equal(ai.calls.length, 1);
  const prompt = JSON.stringify(ai.calls[0].messages);
  assert.match(prompt, /80台分/);
  assert.doesNotMatch(prompt, /控室/, '他式場の資料は渡さない');

  const saved = await messages();
  assert.deepEqual(
    saved.map((m) => m.role),
    ['couple', 'ai'],
  );
  assert.deepEqual(saved[1].sources, [
    { kind: 'knowledge', knowledgeId: parkingId, title: '駐車場のご案内' },
  ]);
});

test('2回目の生成には前の発言が履歴として渡る', async () => {
  const ai = fakeAi({ answer: '無料です。', sources: [{ kind: 'knowledge', id: parkingId }] });
  await askConversation(db, ai, coupleA, conversation.id, '駐車場は挙式当日も無料ですか？');
  assert.match(JSON.stringify(ai.calls[0].messages), /駐車場は使えますか/);
});

test('資料が0件の式場の案件でも毎回生成し、アプリのデータの回答を保存する', async () => {
  const empty = await createConversation(db, coupleA, ids.caseA);
  await db.prepare('UPDATE venue_knowledge SET active=0 WHERE venue_id=?').bind(ids.venueA).run();
  const ai = fakeAi({
    answer: 'やることの記録では、未完了が3件です。',
    sources: [{ kind: 'app', section: 'tasks' }],
  });
  const result = await askConversation(db, ai, coupleA, empty.id, '花火の打ち上げの準備は？');
  await db.prepare('UPDATE venue_knowledge SET active=1 WHERE venue_id=?').bind(ids.venueA).run();
  assert.equal(result.status, 'answered');
  assert.equal(ai.calls.length, 1);
  const saved = (await getConversation(db, coupleA, empty.id)).messages;
  assert.equal(saved[1].sources[0].kind, 'app');
  assert.equal(saved[1].sources[0].section, 'tasks');
  assert.equal(saved[1].handoff, null);
});

test('一般の知識だけの回答は answered で保存され、プランナー確認に送れる', async () => {
  const general = await createConversation(db, coupleA, ids.caseA);
  const ai = fakeAi({
    answer: '一般的には会場の許可が必要とされています。おそらく確認が要ります。',
    sources: [{ kind: 'general' }],
  });
  const result = await askConversation(db, ai, coupleA, general.id, '花火の打ち上げはできますか？');
  assert.equal(result.status, 'answered');
  const saved = (await getConversation(db, coupleA, general.id)).messages;
  assert.deepEqual(saved[1].sources, [{ kind: 'general', title: '一般的な目安' }]);
  assert.equal(saved[1].handoff, 'sendable');
});

test('古い形式の出典は資料の出どころとして読める', async () => {
  const old = await createConversation(db, coupleA, ids.caseA);
  await db
    .prepare(
      "INSERT INTO ai_messages(id,conversation_id,role,body) VALUES ('old-q',?,'couple','Q')",
    )
    .bind(old.id)
    .run();
  await db
    .prepare(
      `INSERT INTO ai_messages(id,conversation_id,role,body,sources_json) VALUES ('old-a',?,'ai','A',?)`,
    )
    .bind(old.id, '[{"title":"駐車場のご案内","knowledgeId":"k1"}]')
    .run();
  const saved = (await getConversation(db, coupleA, old.id)).messages;
  assert.deepEqual(saved[1].sources, [
    { kind: 'knowledge', knowledgeId: 'k1', title: '駐車場のご案内' },
  ]);
  assert.equal(saved[1].handoff, null);
});

test('AIが答えない(null)・出典が無い回答は「担当者に確認します」にする', async () => {
  for (const output of [
    { answer: null, sources: [] },
    { answer: '無料です。', sources: [{ kind: 'knowledge', id: 'unknown' }] },
  ]) {
    const result = await askConversation(
      db,
      fakeAi(output),
      coupleA,
      conversation.id,
      '駐車場の料金を確定額で教えてください',
    );
    assert.equal(result.status, 'no_answer');
    assert.equal((await messages()).at(-1).body, AI_CONVERSATION_NO_ANSWER);
  }
});

test('AIが使えない・失敗したときは何も保存せず unavailable を返す', async () => {
  const before = (await messages()).length;
  const broken = { run: async () => Promise.reject(new Error('down')) };
  const invalid = fakeAi({ answer: 123 });
  for (const ai of [undefined, broken, invalid]) {
    const result = await askConversation(db, ai, coupleA, conversation.id, '駐車場は使えますか？');
    assert.equal(result.status, 'unavailable');
  }
  assert.equal((await messages()).length, before);
});

test('1日50往復を超えたら生成せず「担当者に確認します」を返す', async () => {
  const day = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM ai_messages m JOIN ai_conversations v ON v.id=m.conversation_id
       WHERE v.case_id=? AND m.role='couple' AND date(m.created_at)=date('now')`,
    )
    .bind(ids.caseA)
    .first();
  for (let i = day.n; i < 50; i++)
    await db
      .prepare("INSERT INTO ai_messages(id,conversation_id,role,body) VALUES (?,?,'couple','x')")
      .bind(`filler-${i}`, conversation.id)
      .run();
  const ai = fakeAi({ answer: '無料です。', sources: [{ kind: 'knowledge', id: parkingId }] });
  const result = await askConversation(db, ai, coupleA, conversation.id, '駐車場は使えますか？');
  assert.equal(result.status, 'no_answer');
  assert.equal(ai.calls.length, 0);
});
