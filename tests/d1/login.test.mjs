import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { seedAppFixtures, ids } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import { createD1Auth } from '../../src/lib/d1/auth.ts';
import { passwordLoginLimit, recordPasswordLoginFailure } from '../../src/lib/d1/auth-limits.ts';

let platform, db, auth, users;

before(async () => {
  process.env.NICOMARU_DB = 'd1-local';
  process.env.APP_BASE_URL = 'http://127.0.0.1:3104';
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString('hex');
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.PII_HMAC_KEY = randomBytes(32).toString('base64');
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
  ({ users } = await seedAppFixtures(db, encryptPii));
  auth = createD1Auth(db);
});
after(async () => {
  await platform?.dispose();
});

const signIn = async ({ email, password }) => {
  const response = await auth.handler(
    new Request('http://127.0.0.1:3104/api/auth/sign-in/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://127.0.0.1:3104',
        'x-nicomaru-local-ip': randomUUID(),
      },
      body: JSON.stringify({ email, password }),
    }),
  );
  assert.equal(response.status, 200);
  const cookie = response.headers.getSetCookie().find((c) => c.includes('session_token='));
  return cookie.split(';')[0];
};
const expiresAt = async (cookie) => {
  const token = decodeURIComponent(cookie.split('=')[1]).split('.')[0];
  const row = await db.prepare('SELECT expiresAt FROM session WHERE token=?').bind(token).first();
  return { token, at: new Date(row.expiresAt).getTime() };
};
const age = async (token, seconds) => {
  // DBの期限を最後に延ばしてから seconds 秒たった状態にする（DBの期限は1時間＋更新間隔5分）
  const at = new Date(Date.now() + (3900 - seconds) * 1000).toISOString();
  await db.prepare('UPDATE session SET expiresAt=? WHERE token=?').bind(at, token).run();
};

test('操作が続くあいだはセッションの期限が延び、ログインから1時間で切れない', async () => {
  const cookie = await signIn(users.plannerA);
  const { token } = await expiresAt(cookie);

  // 更新間隔（5分）未満の操作では書き込まない
  await age(token, 120);
  const before = (await expiresAt(cookie)).at;
  assert.ok(await auth.api.getSession({ headers: new Headers({ cookie }) }));
  assert.equal((await expiresAt(cookie)).at, before);

  // 5分を過ぎた操作で、期限を「いまから1時間」へ延ばす
  await age(token, 3000);
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  assert.equal(session.user.email, users.plannerA.email);
  const extended = (await expiresAt(cookie)).at;
  assert.ok(extended > Date.now() + 3890 * 1000, 'DBの期限が最後の操作から1時間＋更新間隔になる');
});

test('DBの期限を過ぎたセッションは使えない', async () => {
  const cookie = await signIn(users.plannerA2);
  const { token } = await expiresAt(cookie);
  await age(token, 3901);
  assert.equal(await auth.api.getSession({ headers: new Headers({ cookie }) }), null);
});

test('パスワードの誤りは送信元IP＋メールごとに20回で止め、成功や他の組み合わせは巻き込まない', async () => {
  const email = users.adminA.email;
  const ip = `203.0.113.${Math.floor(Math.random() * 200)}`;
  // 成功の前の確認は何度呼んでも数えない
  for (let i = 0; i < 30; i++) await passwordLoginLimit(db, email, ip);
  for (let i = 0; i < 20; i++) {
    await passwordLoginLimit(db, email, ip);
    await recordPasswordLoginFailure(db, email, ip);
  }
  await assert.rejects(passwordLoginLimit(db, email, ip), (e) => e.code === 'RATE_LIMITED');
  // 大文字小文字・前後空白の違いは同じ利用者として数える
  await assert.rejects(
    passwordLoginLimit(db, ` ${email.toUpperCase()} `, ip),
    (e) => e.code === 'RATE_LIMITED',
  );
  // 別の回線の本人、同じ回線の別の利用者は止めない
  await passwordLoginLimit(db, email, '198.51.100.7');
  await passwordLoginLimit(db, users.adminB.email, ip);
  // 窓（1時間）を過ぎれば再び試せる
  await db.prepare('UPDATE app_auth_limits SET window_start=0').run();
  await passwordLoginLimit(db, email, ip);
});

test('式場が停止中のとき、パスワードが合った人にだけ停止の理由を返す', async () => {
  const attempt = (password) =>
    auth.handler(
      new Request('http://127.0.0.1:3104/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://127.0.0.1:3104',
          'x-nicomaru-local-ip': randomUUID(),
        },
        body: JSON.stringify({ email: users.plannerA.email, password }),
      }),
    );
  await db.prepare('UPDATE venues SET active=0 WHERE id=?').bind(ids.venueA).run();
  try {
    const right = await attempt(users.plannerA.password);
    assert.equal(right.status, 403);
    assert.equal((await right.json()).code, 'VENUE_SUSPENDED');
    // パスワードが違えば、停止の有無は分からない（在籍の推測に使えない）
    const wrong = await attempt('wrong-password-xx');
    assert.equal(wrong.status, 401);
    assert.equal((await wrong.json()).code, 'INVALID_EMAIL_OR_PASSWORD');
  } finally {
    await db.prepare('UPDATE venues SET active=1 WHERE id=?').bind(ids.venueA).run();
  }
});
