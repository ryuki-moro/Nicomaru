/**
 * 会場の3D再構成（Gaussian splat、SPZ）の登録（#964）の共通部分。サーバーとブラウザーの両方で使う。
 *
 * SPZ は 20MB を超えるので SPLAT_PART_BYTES ずつに分けて送り、R2 の multipart でつなぐ。
 * 1回で送ると、Next.js が middleware を通す本文の上限（10MB）と Workers のメモリ（128MB）に収まらない。
 */

/** SPZ の上限（#439 の条件「30MB 以内」） */
export const SPLAT_MAX_BYTES = 30 * 1024 * 1024;
/** 1回に送る大きさ。R2 の multipart は最後以外が 5MiB 以上・同じ大きさであること */
export const SPLAT_PART_BYTES = 8 * 1024 * 1024;
export const SPLAT_MAX_PARTS = Math.ceil(SPLAT_MAX_BYTES / SPLAT_PART_BYTES);

export const SPLAT_TOO_LARGE = `3Dデータは${SPLAT_MAX_BYTES / 1024 / 1024}MBまでにしてください`;
export const SPLAT_NOT_SPZ = 'SPZ形式の3Dデータ（.spz）を選んでください';

export interface SplatPart {
  partNumber: number;
  etag: string;
}

const MAGIC = 'NGSP';

/**
 * SPZ か。SPZ は全体が gzip で、中身が NGSP で始まる。先頭が分かったところで読むのをやめる。
 * 先頭だけを切り出して渡すと、Workers の DecompressionStream は途中で終わった gzip として何も返さない。
 */
export async function isSpz(file: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<boolean> {
  const reader = file.pipeThrough(new DecompressionStream('gzip')).getReader();
  let head = '';
  try {
    while (head.length < MAGIC.length) {
      const { value } = await reader.read();
      if (!value) return false;
      head += String.fromCharCode(...value.subarray(0, MAGIC.length));
    }
  } catch {
    return false; // gzip でない
  }
  await reader.cancel();
  return head.startsWith(MAGIC);
}
