import { ok, route } from '@/lib/api/route';
import { clientIp, localD1 } from '@/lib/d1/mode';
import { rateLimited, unauthenticated } from '@/lib/errors';
import { passwordLoginSchema } from '@/lib/validation';
import { parsePasswordBody } from '../password-body';
export const POST = route(async (request) => {
  const body = await parsePasswordBody(request, passwordLoginSchema);
  {
    const { localDB } = await import('@/lib/d1/runtime');
    const { passwordLoginLimit, recordPasswordLoginFailure } = await import('@/lib/d1/auth-limits');
    const db = await localDB();
    const ip = clientIp(request.headers);
    const limitIp = localD1() ? undefined : ip;
    await passwordLoginLimit(db, body.email, limitIp);
    const { signInD1WithPassword } = await import('@/lib/d1/auth');
    const result = await signInD1WithPassword(body.email, body.password, ip);
    if (!result.ok) {
      if (result.status === 429) throw rateLimited();
      await recordPasswordLoginFailure(db, body.email, limitIp);
      throw unauthenticated('メールアドレスまたはパスワードが正しくありません');
    }
    const response = ok({ redirectTo: '/' });
    for (const cookie of result.headers.getSetCookie())
      response.headers.append('set-cookie', cookie);
    return response;
  }
});
