/**
 * POST /api/auth/role-switch — テスト用の役割切り替え（src/lib/d1/role-switch.ts）。
 *
 * ROLE_SWITCH_EMAILS に並べたアカウント同士で、ログインし直さずにセッションを切り替える。
 * 判定とセッションの発行は better-auth の内部エンドポイント /role-switch が行い、
 * ここはブラウザの Cookie をそのまま渡して、発行された Set-Cookie を返すだけ。
 */
import { z } from 'zod';

import { ok, parseBody, route } from '@/lib/api/route';
import { landingPathFor, requireAppUser } from '@/lib/auth/session';
import type { Role } from '@/lib/constants';
import { clientIp } from '@/lib/d1/mode';
import { canUseRoleSwitch } from '@/lib/d1/role-switch';
import { forbidden } from '@/lib/errors';
import { appBaseUrl } from '@/lib/app-base-url';

const schema = z.object({ userId: z.string().min(1).max(100) });

export const POST = route(async (request) => {
  const user = await requireAppUser();
  if (!canUseRoleSwitch(user.email)) throw forbidden();
  const { userId } = await parseBody(request, schema);
  const auth = await (await import('@/lib/d1/auth')).d1Auth();
  const result = await auth.handler(
    new Request(new URL('/api/auth/role-switch', appBaseUrl()), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: appBaseUrl(),
        cookie: request.headers.get('cookie') ?? '',
        'x-nicomaru-local-ip': clientIp(request.headers),
      },
      body: JSON.stringify({ userId }),
    }),
  );
  if (!result.ok) throw forbidden('このアカウントには切り替えられません');
  const { role } = (await result.json()) as { role: Role };
  const response = ok({ redirectTo: landingPathFor(role) });
  response.headers.set('Cache-Control', 'no-store');
  for (const cookie of result.headers.getSetCookie()) response.headers.append('set-cookie', cookie);
  return response;
});
