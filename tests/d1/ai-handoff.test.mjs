import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import {
  askConversation,
  createConversation,
  getConversation,
  handoffToChat,
} from '../../src/lib/d1/ai-conversations.ts';
import { createKnowledge } from '../../src/lib/d1/faq.ts';
import { listMessages, retractMessage } from '../../src/lib/d1/messages.ts';

// Issue #814: AIが答えられなかった質問を案件チャットへ引き継ぐ
let platform, db, conversation, otherConversation, unanswered, answered;
const user = (name, role, venueId) => ({ id: ids[name], role, venueId });
const adminA = user('adminA', 'admin', ids.venueA);
const coupleA = user('coupleA', 'couple', ids.venueA);
const coupleB = user('coupleB', 'couple', ids.venueB);
const plannerA = user('plannerA', 'planner', ids.venueA);
const QUESTION = '花火の打ち上げはできますか？';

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
  const knowledgeId = await createKnowledge(db, adminA, {
    title: '駐車場のご案内',
    body: '駐車場は80台分あり、挙式当日は無料でご利用いただけます。',
  });
  // 花火の質問は一般の知識で答える（プランナー確認の対象）。それ以外は資料で答える
  const ai = {
    run: async (_model, input) => ({
      response: JSON.stringify(
        JSON.stringify(input.messages).includes('花火')
          ? { answer: '一般的には会場の許可が必要とされています。', sources: [{ kind: 'general' }] }
          : { answer: '無料です。', sources: [{ kind: 'knowledge', id: knowledgeId }] },
      ),
    }),
  };
  conversation = await createConversation(db, coupleA, ids.caseA);
  await askConversation(db, ai, coupleA, conversation.id, '駐車場は使えますか？');
  await askConversation(db, ai, coupleA, conversation.id, QUESTION);
  const saved = (await getConversation(db, coupleA, conversation.id)).messages;
  answered = saved[1];
  unanswered = saved[3];
  otherConversation = await createConversation(db, coupleB, ids.caseB);
  await askConversation(db, ai, coupleB, otherConversation.id, QUESTION);
});
after(async () => platform?.dispose());

const status = (error) => error?.status ?? error?.code;
const rejects = (promise, expected) =>
  assert.rejects(promise, (error) => [expected, String(expected)].includes(status(error)));
const chat = async (viewer, caseId) =>
  (await listMessages(db, viewer, caseId, { limit: 50 })).items;

test('答えられなかった回答だけが送れる状態になる', async () => {
  const saved = (await getConversation(db, coupleA, conversation.id)).messages;
  assert.deepEqual(
    saved.map((m) => m.handoff),
    [null, null, null, 'sendable'],
  );
});

test('質問を元の文面のまま案件チャットへ送り、引き継ぎの印が付く', async () => {
  const sent = await handoffToChat(db, coupleA, conversation.id, unanswered.id);
  assert.equal(sent.body, QUESTION);
  assert.equal(sent.aiHandoff, true);
  assert.equal(sent.senderSide, 'couple');

  for (const viewer of [coupleA, plannerA]) {
    const found = (await chat(viewer, ids.caseA)).filter((m) => m.aiHandoff);
    assert.deepEqual(
      found.map((m) => m.body),
      [QUESTION],
    );
  }
  assert.equal((await getConversation(db, coupleA, conversation.id)).messages[3].handoff, 'sent');
});

test('同じ質問は二重に送れず、取り消した後は送り直せる', async () => {
  await rejects(handoffToChat(db, coupleA, conversation.id, unanswered.id), 409);
  assert.equal((await chat(coupleA, ids.caseA)).filter((m) => m.aiHandoff).length, 1);

  const sent = (await chat(coupleA, ids.caseA)).find((m) => m.aiHandoff);
  await retractMessage(db, coupleA, sent.id);
  assert.equal((await chat(coupleA, ids.caseA)).filter((m) => m.aiHandoff).length, 0);
  assert.equal(
    (await getConversation(db, coupleA, conversation.id)).messages[3].handoff,
    'sendable',
  );
  await handoffToChat(db, coupleA, conversation.id, unanswered.id);
  assert.equal((await chat(coupleA, ids.caseA)).filter((m) => m.aiHandoff).length, 1);
});

test('答えられた回答・質問の発言・存在しない発言は送れない', async () => {
  const question = (await getConversation(db, coupleA, conversation.id)).messages[2];
  await rejects(handoffToChat(db, coupleA, conversation.id, answered.id), 400);
  await rejects(handoffToChat(db, coupleA, conversation.id, question.id), 400);
  await rejects(handoffToChat(db, coupleA, conversation.id, crypto.randomUUID()), 404);
});

test('他人の会話・プランナーからは送れず、チャットにも出ない', async () => {
  const otherAnswer = (await getConversation(db, coupleB, otherConversation.id)).messages[1];
  assert.equal(otherAnswer.handoff, 'sendable');
  // 他の案件の新郎新婦
  await rejects(handoffToChat(db, coupleA, otherConversation.id, otherAnswer.id), 404);
  await rejects(handoffToChat(db, coupleB, conversation.id, unanswered.id), 404);
  // 自分の会話の回答 ID でも、別の会話を指定したら 404
  await rejects(handoffToChat(db, coupleA, conversation.id, otherAnswer.id), 404);
  // 同じ案件のプランナー
  await rejects(handoffToChat(db, plannerA, conversation.id, unanswered.id), 404);
  assert.equal((await chat(coupleB, ids.caseB)).filter((m) => m.aiHandoff).length, 0);
});
