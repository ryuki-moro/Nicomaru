import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { createD1Auth } from '../../src/lib/d1/auth.ts';
import { listSwitchTargets } from '../../src/lib/d1/role-switch.ts';

const BASE = 'http://127.0.0.1:3104';
let platform, db, auth, seeded;

const post = (path, body, cookie = '') =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
        cookie,
        'x-nicomaru-local-ip': randomUUID(),
      },
      body: JSON.stringify(body),
    }),
  );
/** Set-Cookie から次の要求に付ける Cookie ヘッダーを作る */
const cookieOf = (response) =>
  response.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
const whoAmI = async (cookie) => {
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return session?.user.email ?? null;
};
const signIn = async (name) => {
  const { email, password } = seeded.users[name];
  const response = await post('/sign-in/email', { email, password });
  assert.equal(response.status, 200);
  return cookieOf(response);
};

before(async () => {
  process.env.NICOMARU_DB = 'd1-local';
  process.env.APP_BASE_URL = BASE;
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString('hex');
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.PII_HMAC_KEY = randomBytes(32).toString('base64');
  // system・plannerA・coupleA を1つの切り替え仲間にする（plannerB は入れない）
  process.env.ROLE_SWITCH_EMAILS =
    'system@example.test, PLANNERA@example.test,couplea@example.test,suspended@example.test';
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of (await readdir('cloudflare/migrations')).sort()) {
    const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
    await db.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  seeded = await seedAppFixtures(db, encryptPii);
  auth = createD1Auth(db);
});
after(async () => {
  delete process.env.ROLE_SWITCH_EMAILS;
  await platform?.dispose();
});

test('一覧にあるアカウント同士は、利用中のものだけが切り替え先に並ぶ', async () => {
  const targets = await listSwitchTargets(db, { email: 'system@example.test' });
  assert.deepEqual(
    targets.map((t) => [t.email, t.role]),
    [
      ['system@example.test', 'system_admin'],
      ['plannera@example.test', 'planner'],
      ['couplea@example.test', 'couple'],
    ],
  );
  assert.deepEqual(await listSwitchTargets(db, { email: 'plannerb@example.test' }), []);
});

test('システム管理者 → プランナー → 新郎新婦 → システム管理者と切り替えられ、前のセッションは無効になる', async () => {
  let cookie = await signIn('system');
  for (const [id, email] of [
    [ids.plannerA, 'plannera@example.test'],
    [ids.coupleA, 'couplea@example.test'],
    [ids.system, 'system@example.test'],
  ]) {
    const response = await post('/role-switch', { userId: id }, cookie);
    assert.equal(response.status, 200);
    const next = cookieOf(response);
    assert.equal(await whoAmI(next), email);
    assert.equal(await whoAmI(cookie), null, '切り替え前のセッションは消える');
    cookie = next;
  }
});

test('一覧に無い・停止中・未ログインのアカウントには切り替えられない', async () => {
  const cookie = await signIn('system');
  for (const id of [ids.plannerB, ids.suspended, 'no-such-user'])
    assert.equal((await post('/role-switch', { userId: id }, cookie)).status, 403);
  assert.equal(await whoAmI(cookie), 'system@example.test', '拒否されたらセッションはそのまま');
  assert.equal((await post('/role-switch', { userId: ids.plannerA })).status, 401);
  // 一覧に無い利用者は、一覧のアカウントにも切り替えられない
  const outsider = await signIn('plannerB');
  assert.equal((await post('/role-switch', { userId: ids.system }, outsider)).status, 403);
});
