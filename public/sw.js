/*
 * 個人情報を保存しないネットワーク専用Service Worker。
 * CacheStorage・オフライン代替ページ・送信再試行を使わない。
 * HTML/RSC/API/署名付きダウンロードURLをキャッシュ対象へ追加しないこと。
 *
 * 例外として、同じ配信元への GET が Cloudflare の Error 1102（Worker の CPU 時間上限）で
 * 失敗したときだけ、少し待って最大2回まで同じ要求を送り直す（#902・#879）。
 * GET 以外（フォーム送信など）・別の配信元・ほかのエラーには手を出さない。
 */
const RETRY_DELAYS_MS = [300, 800];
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
  for (const delay of RETRY_DELAYS_MS) {
    const response = await fetch(request);
    if (!(await isCpuLimitError(response))) return response;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return fetch(request);
}

async function isCpuLimitError(response) {
  if (response.status !== 503) return false;
  try {
    return (await response.clone().text()).includes('error code: 1102');
  } catch {
    return false;
  }
}
