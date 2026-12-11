import { RATE_LIMITS } from '@/lib/constants';
import { hmacHash, normalizeEmail } from '@/lib/crypto';
import { rateLimited } from '@/lib/errors';
import type { D1Database } from '@cloudflare/workers-types';

const PASSWORD_LOGIN = RATE_LIMITS.password_login;
const passwordFailureKey = (email: string, ip: string) =>
  hmacHash(`password_login_failure:${ip}:${normalizeEmail(email)}`);

/** 固定窓のカウンタを1つ進め、進めた後の回数を返す。鍵はハッシュ済みで渡す。 */
async function bump(db: D1Database, hashedKey: string, windowSeconds: number) {
  const now = Date.now();
  const row = await db
    .prepare(
      `INSERT INTO app_auth_limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET
    count=CASE WHEN window_start<=? THEN 1 ELSE count+1 END,
    window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END RETURNING count`,
    )
    .bind(hashedKey, now, now - windowSeconds * 1000, now - windowSeconds * 1000)
    .first<{ count: number }>();
  return row?.count;
}
async function limit(db: D1Database, key: string, max: number, windowSeconds: number) {
  const count = await bump(db, hmacHash(key), windowSeconds);
  if (count === undefined || count > max) throw rateLimited();
}
/** 利用者単位の固定窓レート制限。超えたら 429。 */
export async function userRateLimit(
  db: D1Database,
  name: string,
  userId: string,
  rule: { windowSeconds: number; max: number },
) {
  await limit(db, `${name}:${userId}`, rule.max, rule.windowSeconds);
}
/** ゲストの出欠回答。送信元IP＋回答URLで数え、同じURLを使う別回線のゲストを巻き込まない。 */
export async function guestRsvpLimit(db: D1Database, tokenHash: string, ip: string) {
  const { windowSeconds, max } = RATE_LIMITS.guest_rsvp;
  await limit(db, `guest_rsvp:${ip}:${tokenHash}`, max, windowSeconds);
}
export async function authLimit(
  db: D1Database,
  operation: 'otp_request' | 'otp_verify' | 'initial_register' | 'password_reset',
  email: string,
  ip = 'local-ip',
) {
  const normalized = normalizeEmail(email);
  const max = { otp_request: 5, otp_verify: 20, initial_register: 10, password_reset: 10 }[
    operation
  ];
  // 再送間隔を先に見る。断られた再送で1時間の枠まで減らすと、送られていないのに
  // 連打しただけで1時間発行できなくなる。
  if (operation === 'otp_request') await limit(db, `otp_resend:${normalized}`, 1, 60);
  await limit(db, `${operation}:${ip}`, operation === 'otp_verify' ? 200 : 100, 3600);
  // 検証の上限をメール単位にすると、第三者の誤入力で本人まで締め出される。
  // 総当たりはコードごとの失効（誤り5回）と再送制限で抑える。
  const subject = operation === 'otp_verify' ? `${ip}:${normalized}` : normalized;
  await limit(db, `${operation}:${subject}`, max, 3600);
}

/**
 * パスワードログインの試行前に呼ぶ。送信元IP＋メールごとの失敗回数（5-3）が上限なら 429。
 * 失敗の上限をメールだけで数えると、第三者がわざと間違えるだけで本人を締め出せる。
 * 送信元IPごとの試行回数は better-auth の rateLimit（/sign-in/email）が見る。
 */
export async function passwordLoginLimit(db: D1Database, email: string, ip = 'local-ip') {
  const row = await db
    .prepare('SELECT count FROM app_auth_limits WHERE key=? AND window_start>?')
    .bind(passwordFailureKey(email, ip), Date.now() - PASSWORD_LOGIN.windowSeconds * 1000)
    .first<{ count: number }>();
  if (row && row.count >= PASSWORD_LOGIN.max) throw rateLimited();
}
/** パスワードの誤りを1回数える。成功したログインは数えない。 */
export async function recordPasswordLoginFailure(db: D1Database, email: string, ip = 'local-ip') {
  await bump(db, passwordFailureKey(email, ip), PASSWORD_LOGIN.windowSeconds);
}
