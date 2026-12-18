// 本番Workerの前段。Next.js を起こさずに返せる要求だけを、ここで返す（#879）。
//
// Workers の無料プランは1要求あたりCPU 10ms まで。Next.js は軽い経路でも 5〜17ms 使い、
// 超えると Cloudflare の Error 1102（503）になる。ここで返す要求は 1〜3ms で済む。
// 振る舞いは Next 側（src/app/api/health/route.ts・src/app/page.tsx）と同じにそろえる。

/** better-auth のセッションCookie（src/lib/auth/session-cookie.ts と同じ名前）。 */
const SESSION_COOKIES = ['__Secure-better-auth.session_token', 'better-auth.session_token'];

/** Cookie ヘッダーに、値の入ったセッションCookieがあるか。 */
export function hasSessionCookie(cookieHeader) {
  if (!cookieHeader) return false;
  return cookieHeader.split(';').some((part) => {
    const eq = part.indexOf('=');
    if (eq < 0) return false;
    const name = part.slice(0, eq).trim();
    return SESSION_COOKIES.includes(name) && part.slice(eq + 1).trim() !== '';
  });
}

/**
 * Next.js へ渡さずに返す応答。対象外なら null（Next.js へ渡す）。
 *
 *   /favicon.ico … ファイルが無く、Next.js が404画面を描いて毎回CPU上限を超えていた。
 *                  アイコン（public/icons/icon.svg）へ転送する
 *   /api/health  … D1 へ SELECT 1。応答は Next 側の route.ts と同じ
 *   /            … セッションCookieが無ければ未ログインなので /login へ。
 *                  Cookie があるときは役割ごとの行き先が要るので Next.js へ渡す
 */
export async function frontDoor(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  switch (url.pathname) {
    case '/favicon.ico':
      return new Response(null, {
        status: 301,
        headers: { location: '/icons/icon.svg', 'cache-control': 'public, max-age=86400' },
      });
    case '/api/health':
      return health(env);
    case '/':
      if (hasSessionCookie(request.headers.get('cookie'))) return null;
      return new Response(null, {
        status: 307,
        headers: { location: '/login', 'cache-control': 'private, no-store' },
      });
    default:
      return null;
  }
}

async function health(env) {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  try {
    const row = await env.DB.prepare('SELECT 1 AS ok').first();
    if (row?.ok !== 1) throw new Error('probe failed');
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  } catch {
    return new Response(JSON.stringify({ ok: false }), { status: 503, headers });
  }
}

/** 覚えて使い回すログイン前の画面と、中身を変えるクエリ（src/app/(public)/login・password）。 */
const PUBLIC_PAGES = ['/login', '/login/staff', '/password'];
const PAGE_QUERY_KEYS = ['next', 'reset', 'mode', 'notice'];

/**
 * ログイン前の画面の応答を、この Worker（isolate）の中で覚えて使い回す（#887）。
 *
 * 未ログインで開いた /login などは、パスとクエリが同じなら誰が開いても同じ HTML になる。
 * Next.js の描画は1回 10〜70ms かかり無料プランの CPU 10ms を超えるため、2回目からは覚えた応答を返す。
 * 配備すると isolate が入れ替わり、覚えた応答も消える。
 * ログイン中・RSC などの Next.js 向けの要求、知らないクエリ（再設定のトークンなど）は覚えない。
 */
export function publicPageMemory(max = 50) {
  const pages = new Map();
  return async (request, render) => {
    const key = pageKey(request);
    if (!key) return render();
    const hit = pages.get(key);
    if (hit) return new Response(hit.body, { status: 200, headers: hit.headers });
    const response = await render();
    if (
      response.status !== 200 ||
      response.headers.has('set-cookie') ||
      !response.headers.get('content-type')?.startsWith('text/html')
    )
      return response;
    const page = { body: await response.text(), headers: [...response.headers] };
    if (pages.size >= max) pages.delete(pages.keys().next().value);
    pages.set(key, page);
    return new Response(page.body, { status: 200, headers: page.headers });
  };
}

function pageKey(request) {
  if (request.method !== 'GET' || hasSessionCookie(request.headers.get('cookie'))) return null;
  for (const name of request.headers.keys()) {
    if (name === 'rsc' || name.startsWith('next-')) return null;
  }
  const url = new URL(request.url);
  if (!PUBLIC_PAGES.includes(url.pathname)) return null;
  for (const name of url.searchParams.keys()) {
    if (!PAGE_QUERY_KEYS.includes(name)) return null;
  }
  return url.origin + url.pathname + url.search;
}
