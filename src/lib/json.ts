/**
 * DB の JSON 列（TEXT）の読み取り。
 * 壊れた値や空の値が1行あっても一覧・詳細が 500 にならないよう、読めなければ初期値を返す。
 * 型は書き込み側の検証を信じて当てるだけで、中身の形までは見ない。
 */
export function readJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** 文字列の配列として読む。配列でない値と文字列でない要素は落とす。 */
export function readStringList(text: string | null | undefined): string[] {
  const value = readJson<unknown>(text, []);
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}
