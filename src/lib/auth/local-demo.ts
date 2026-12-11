import { isLocalD1Origin } from '@/lib/d1/mode';

export function isLoopbackHost(host: string): boolean {
  try {
    const parsed = new URL(`http://${host}`);
    return (
      parsed.host === host.toLowerCase() &&
      !parsed.username &&
      !parsed.password &&
      ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/** npm run demo -- --lan のときだけ、起動スクリプトが決めたLANのHost（例 192.168.1.5:3105）。 */
function lanDemoHost(): string | null {
  const lan = process.env.NICOMARU_DEMO_LAN_ORIGIN;
  return lan && isLocalD1Origin(lan) ? new URL(lan).host : null;
}

const isPrivateIpv4 = (ip: string) =>
  /^(::ffff:)?(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d{1,3}\.\d{1,3}(\.\d{1,3})?$/.test(ip);

/** 同一オリジンのブラウザ操作だけを受け付ける。ネットワーク制限はランチャーのbindが担う。 */
export function isLocalDemoRequestAllowed(request: Request): boolean {
  const url = new URL(request.url);
  const host = request.headers.get('host');
  const lanHost = lanDemoHost();
  const allowedHost = (h: string) => isLoopbackHost(h) || (lanHost !== null && h === lanHost);
  if (request.method !== 'POST' || !host || !allowedHost(host) || !allowedHost(url.host))
    return false;
  // Next.jsは内部URLをlocalhostに正規化する場合がある。ブラウザのOriginは実際のHostと照合する。
  const browserOrigin = new URL(`${url.protocol}//${host}`);
  if (browserOrigin.port !== url.port || request.headers.get('origin') !== browserOrigin.origin)
    return false;
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    return false;

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') return false;

  const forwardedHost = request.headers.get('x-forwarded-host');
  if (forwardedHost && forwardedHost.toLowerCase() !== host.toLowerCase()) return false;
  const forwardedFor = request.headers.get('x-forwarded-for');
  if (
    forwardedFor &&
    !forwardedFor
      .split(',')
      .every(
        (ip) =>
          ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip.trim()) ||
          (lanHost !== null && isPrivateIpv4(ip.trim())),
      )
  )
    return false;

  return true;
}
