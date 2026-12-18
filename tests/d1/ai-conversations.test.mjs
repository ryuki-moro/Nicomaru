import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import {
  appendMessage,
  createConversation,
  getConversation,
  listConversations,
} from '../../src/lib/d1/ai-conversations.ts';

// Issue #811: AI会話の履歴。自分の案件だけ作成・取得でき、他の案件は404になることを確かめる
let platform, db;
const user = (name, role, venueId) => ({ id: ids[name], role, venueId });
const coupleA = user('coupleA', 'couple', ids.venueA);
const coupleB = user('coupleB', 'couple', ids.venueB);
const plannerA = user('plannerA', 'planner', ids.venueA);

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

const isNotFound = (error) => error?.code === 'NOT_FOUND' || error?.status === 404;

test('自分の案件の会話を作成し、発言を保存して取得できる', async () => {
  const conversation = await createConversation(db, coupleA, ids.caseA);
  assert.equal(conversation.case_id, ids.caseA);
  assert.deepEqual(conversation.messages, []);

  await appendMessage(db, coupleA, conversation.id, {
    role: 'couple',
    body: '駐車場は使えますか？',
  });
  await appendMessage(db, coupleA, conversation.id, {
    role: 'ai',
    body: '駐車場は80台分あり、挙式当日は無料です。',
    sources: [{ kind: 'knowledge', title: '駐車場のご案内', knowledgeId: 'knowledge-1' }],
  });

  const fetched = await getConversation(db, coupleA, conversation.id);
  assert.equal(fetched.messages.length, 2);
  assert.equal(fetched.messages[0].role, 'couple');
  assert.equal(fetched.messages[1].role, 'ai');
  assert.deepEqual(fetched.messages[1].sources, [
    { kind: 'knowledge', title: '駐車場のご案内', knowledgeId: 'knowledge-1' },
  ]);

  const list = await listConversations(db, coupleA, ids.caseA);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, conversation.id);
});

test('担当プランナーは自式場の案件の会話を見られる', async () => {
  const [conversation] = await listConversations(db, plannerA, ids.caseA);
  const fetched = await getConversation(db, plannerA, conversation.id);
  assert.equal(fetched.messages.length, 2);
});

test('他の案件の会話は作成・取得・一覧のいずれも404になる', async () => {
  const [conversation] = await listConversations(db, coupleA, ids.caseA);
  await assert.rejects(createConversation(db, coupleB, ids.caseA), isNotFound);
  await assert.rejects(getConversation(db, coupleB, conversation.id), isNotFound);
  await assert.rejects(listConversations(db, coupleB, ids.caseA), isNotFound);
  await assert.rejects(
    appendMessage(db, coupleB, conversation.id, { role: 'couple', body: '横入り' }),
    isNotFound,
  );
});

// Issue #873: プランナーが案件の画面から会話を読む。読めるのは担当プランナーと自式場の管理者だけ
test('自式場の管理者は会話を読める', async () => {
  const adminA = user('adminA', 'admin', ids.venueA);
  const [conversation] = await listConversations(db, adminA, ids.caseA);
  const fetched = await getConversation(db, adminA, conversation.id);
  assert.equal(fetched.messages.length, 2);
});

test('担当外のプランナー・他式場の管理者は会話を一覧・取得できない', async () => {
  const [conversation] = await listConversations(db, coupleA, ids.caseA);
  for (const outsider of [
    user('plannerA2', 'planner', ids.venueA),
    user('adminB', 'admin', ids.venueB),
  ]) {
    await assert.rejects(listConversations(db, outsider, ids.caseA), isNotFound);
    await assert.rejects(getConversation(db, outsider, conversation.id), isNotFound);
  }
});
