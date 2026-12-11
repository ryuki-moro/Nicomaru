import type { AppUser, ResolvedUser } from '@/lib/auth/session';
import { OTP, PASSWORD_MIN_LENGTH, SESSION } from '@/lib/constants';
import { hmacHash } from '@/lib/crypto';
import type { D1Database } from '@cloudflare/workers-types';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins';
import { headers } from 'next/headers';
import { deliverMail } from './mailbox';
import { demoLogin } from './mode';
import { roleSwitchPlugin } from './role-switch-plugin';
import { localDB } from './runtime';

/** 式場の停止でログインできないことを route へ伝える印。 */
export const VENUE_SUSPENDED_CODE = 'VENUE_SUSPENDED';

/** トークンはフラグメントに置き、サーバーのアクセスログとReferer に残さない。 */
export const passwordLink = (mode: 'reset' | 'invite', token: string) =>
  `${process.env.APP_BASE_URL}/password?mode=${mode}#token=${encodeURIComponent(token)}`;

// better-auth は初回の要求で全テーブルの列情報を D1 に問い合わせる。要求ごとに作り直すと
// その問い合わせが毎回走り、画面1つの描画時間の半分近くを占めていたため、接続ごとに使い回す。
const authByDB = new WeakMap<D1Database, ReturnType<typeof createD1Auth>>();
export async function d1Auth() {
  const db = await localDB();
  let auth = authByDB.get(db);
  if (!auth) authByDB.set(db, (auth = createD1Auth(db)));
  return auth;
}
/** メールアドレス＋パスワードで認証する。成功時の応答は Set-Cookie を持つ。 */
export async function signInD1WithPassword(email: string, password: string, ip: string) {
  return (await d1Auth()).handler(
    new Request(new URL('/api/auth/sign-in/email', process.env.APP_BASE_URL), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: process.env.APP_BASE_URL!,
        'x-nicomaru-local-ip': ip,
      },
      body: JSON.stringify({ email, password }),
    }),
  );
}

export function createD1Auth(db: D1Database) {
  return betterAuth({
    database: db,
    baseURL: process.env.APP_BASE_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      // 再設定と初回設定は同じトークン形式。初回設定のトークンは staff.ts が72時間で発行する。
      sendResetPassword: async ({ user, token }) => {
        const result = await deliverMail(db, {
          kind: 'password',
          email: user.email,
          url: passwordLink('reset', token),
          subject: '【Bellink】パスワード再設定のご案内',
          text: `${user.name} 様

下のリンクから新しいパスワードを設定してください。

${passwordLink('reset', token)}

・リンクの有効期限は1時間です。
・お心当たりのない場合は、このメールを破棄してください。パスワードは変わりません。`,
        });
        if (!result.delivered && result.reason === 'provider_error')
          console.error('[d1-auth] パスワード再設定メールの送信に失敗しました');
      },
    },
    plugins: [
      emailOTP({
        otpLength: OTP.length,
        expiresIn: OTP.ttlSeconds,
        allowedAttempts: OTP.verifyFailuresBeforeInvalidation,
        disableSignUp: true,
        storeOTP: { hash: async (code) => hmacHash(`otp:${code}`) },
        sendVerificationOTP: async ({ email, otp }) => {
          const minutes = Math.round(OTP.ttlSeconds / 60);
          const result = await deliverMail(db, {
            kind: 'otp',
            email,
            code: otp,
            expiresAt: new Date(Date.now() + OTP.ttlSeconds * 1000).toISOString(),
            subject: 'ログイン確認コード（Bellink）',
            text: `ログイン確認コード: ${otp}

このコードの有効期限は${minutes}分です。
お心当たりがない場合は、このメールを破棄してください。`,
          });
          // 登録の有無を応答で区別させないため、送信失敗も例外にせず記録だけ残す。
          if (!result.delivered && result.reason === 'provider_error')
            console.error('[d1-auth] 確認コードのメール送信に失敗しました');
        },
      }),
      roleSwitchPlugin(db),
    ],
    // 最後の操作から1時間で切れる。updateAge を既定（1日）のままにすると期限が延びず、
    // 操作中でもログインから1時間で締め出される。DBの期限は更新間隔ごとにしか延びないので、
    // その分だけ長く持たせ、ちょうど1時間の判定は middleware が延ばす Cookie の期限に任せる。
    session: {
      expiresIn: SESSION.ttlSeconds + SESSION.refreshAfterSeconds,
      updateAge: SESSION.refreshAfterSeconds,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        // npm run demo は全員が 127.0.0.1 の役割ログインを共有するので、デモに限り外す。
        '/sign-in/email': demoLogin() ? false : { window: 60, max: 10 },
        // 公開API側でメール別・IP別の永続制限を先に適用する。
        '/email-otp/send-verification-otp': false,
        '/sign-in/email-otp': false,
      },
    },
    advanced: { ipAddress: { ipAddressHeaders: ['x-nicomaru-local-ip'] } },
    databaseHooks: {
      session: {
        create: {
          before: async (session, context) => {
            const profile = await db
              .prepare(
                `SELECT p.status,p.role,v.active AS venue_active FROM user_profiles p
                LEFT JOIN venues v ON v.id=p.venue_id WHERE p.id=?`,
              )
              .bind(session.userId)
              .first<{ status: string; role: string; venue_active: number | null }>();
            // 停止中の式場に属する職員・新郎新婦も新規ログインさせない。
            // 式場の停止だけは理由を返す。パスワードが合ったあとの判定なので、在籍の推測には使えない。
            if (profile?.status === 'active' && profile.venue_active === 0)
              throw new APIError('FORBIDDEN', {
                code: VENUE_SUSPENDED_CODE,
                message: VENUE_SUSPENDED_CODE,
              });
            if (profile?.status !== 'active') throw new APIError('FORBIDDEN');
            if (context?.path === '/sign-in/email-otp' && profile.role !== 'couple')
              throw new APIError('FORBIDDEN');
            return { data: session };
          },
        },
      },
    },
  });
}

export async function resolveD1User(): Promise<ResolvedUser> {
  // 先にheaders()を読み、静的生成時はDBへ接続する前に動的描画へ切り替える。
  const requestHeaders = await headers();
  const session = await (await d1Auth()).api.getSession({ headers: requestHeaders });
  if (!session) return { state: 'anonymous' };
  return resolveProfileState(await localDB(), session.user);
}

/**
 * セッションの利用者が今も使えるかを、D1の現在の状態で決める。
 * 式場の停止ではセッションを消さないので、全ての画面・APIがここで止まる。
 */
export async function resolveProfileState(
  db: D1Database,
  authUser: { id: string; name: string; email: string },
): Promise<ResolvedUser> {
  const row = await db
    .prepare(
      `SELECT p.role,p.venue_id,p.status,v.active AS venue_active FROM user_profiles p
      LEFT JOIN venues v ON v.id=p.venue_id WHERE p.id=?`,
    )
    .bind(authUser.id)
    .first<{
      role: AppUser['role'];
      venue_id: string | null;
      status: string;
      venue_active: number | null;
    }>();
  // 利用者の停止に加え、式場の停止でも既存セッションを使えなくする。
  if (row?.status === 'active' && row.venue_active === 0)
    return { state: 'inactive', reason: 'venue_suspended' };
  if (!row || row.status !== 'active') return { state: 'inactive' };
  return {
    state: 'active',
    user: {
      id: authUser.id,
      authUserId: authUser.id,
      role: row.role,
      venueId: row.venue_id,
      displayName: authUser.name,
      email: authUser.email,
    },
  };
}
