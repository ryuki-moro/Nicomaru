/**
 * AIデモのモニターへ通知する先を決める。
 * 通知には入力本文が含まれるため、このPCのループバック（http）だけを許す。
 * 未設定（本番）・不正な値・外部ホストはすべて null（何も送らない）。
 */
export function resolveMonitorUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}
