/**
 * better-auth の内部エンドポイント /role-switch（テスト用の役割切り替え）。
 *
 * better-auth の handler は公開していないので、このエンドポイントは /api/auth/role-switch の
 * Route Handler からだけ呼ばれる。それでも許可の判定はここでも行い、呼び出し元に頼らない。
 * 新しいセッションは通常のログインと同じ databaseHooks（利用中のプロフィールに限る）を通る。
 */
import type { D1Database } from '@cloudflare/workers-types';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { findSwitchTarget } from './role-switch';

export function roleSwitchPlugin(db: D1Database) {
  return {
    id: 'nicomaru-role-switch',
    endpoints: {
      nicomaruRoleSwitch: createAuthEndpoint(
        '/role-switch',
        { method: 'POST', requireHeaders: true },
        async (ctx) => {
          const current = await getSessionFromCtx(ctx);
          if (!current) throw new APIError('UNAUTHORIZED');
          const userId = (ctx.body as { userId?: unknown } | undefined)?.userId;
          if (typeof userId !== 'string') throw new APIError('BAD_REQUEST');
          const target = await findSwitchTarget(db, current.user.email, userId);
          if (!target) throw new APIError('FORBIDDEN');
          const user = await ctx.context.internalAdapter.findUserById(target.id);
          if (!user) throw new APIError('FORBIDDEN');
          const session = await ctx.context.internalAdapter.createSession(user.id);
          if (!session) throw new APIError('FORBIDDEN');
          // 切り替え前のセッションは残さない（同じブラウザで1つだけ有効にする）
          await ctx.context.internalAdapter.deleteSession(current.session.token);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ role: target.role });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
