/*
 * 個人情報を保存しないネットワーク専用Service Worker。
 * CacheStorage・オフライン代替ページ・送信再試行を使わない。
 * HTML/RSC/API/署名付きダウンロードURLをキャッシュ対象へ追加しないこと。
 *
 * 例外として、同じ配信元への GET が Cloudflare の Error 1102（Worker の CPU 時間上限）で
 * 失敗したときだけ、少し待って最大3回まで同じ要求を送り直す（#902・#879）。
 * 最初の要求から5秒を過ぎたら送り直さず、そのエラーを返す。上限で止められている間は
 * 何回送っても通らず、1回の失敗に数秒かかるため、待たせ続けないようにする。
 * 1102 の応答は2種類ある。curl などには本文 "error code: 1102" の文字だけ、
 * ブラウザーには Cloudflare の HTML のエラー画面（<span class="cf-error-code">1102</span>）が返る。
 * GET 以外（フォーム送信など）・別の配信元・ほかのエラーには手を出さない。
 */
const RETRY_DELAYS_MS = [300, 800, 1500];
const RETRY_BUDGET_MS = 5000;
const CPU_LIMIT_BODY = /error code: 1102|class="cf-error-code">1102</;
const SKIP_PREFIXES = ['/_next/static/', '/icons/'];

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (SKIP_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;
  event.respondWith(fetchRetrying1102(request));
});

async function fetchRetrying1102(request) {
  const startedAt = Date.now();
  let response = await fetch(request);
  for (const delay of RETRY_DELAYS_MS) {
    if (!(await isCpuLimitError(response))) return response;
    // 待ったあとの送り直しが5秒を超えて始まるなら、ここで諦める
    if (Date.now() - startedAt + delay > RETRY_BUDGET_MS) return response;
    await new Promise((resolve) => setTimeout(resolve, delay));
    response = await fetch(request);
  }
  return response;
}

async function isCpuLimitError(response) {
  if (response.status !== 503) return false;
  try {
    return CPU_LIMIT_BODY.test(await response.clone().text());
  } catch {
    return false;
  }
}
