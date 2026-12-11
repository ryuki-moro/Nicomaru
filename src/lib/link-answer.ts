/**
 * 共有リンクで受け取るやること（options.linkAnswer）。
 *
 * プロフィールムービーのような大きな動画は、アプリのファイル上限（1件5MB・1案件100MB）に収まらない。
 * そこで動画そのものは受け取らず、ギガファイル便や Google ドライブなどの共有URLを
 * テキスト形式の回答として受け取る。保存は通常のテキスト回答と同じ（text_value）。
 *
 * options の形: `{ linkAnswer: { label?: string; hint?: string } }`
 *   - label: 入力欄の見出し（既定「共有リンク（URL）」）
 *   - hint: 入力欄の下に出す補足（例: リンクの有効期限への注意）
 */
export interface LinkAnswerConfig {
  label: string;
  hint: string | null;
}

export const LINK_ANSWER_MAX_LENGTH = 2000;

export function linkAnswerOf(options: Record<string, unknown> | null | undefined) {
  const raw = options?.linkAnswer;
  if (!raw || typeof raw !== 'object') return null;
  const { label, hint } = raw as { label?: unknown; hint?: unknown };
  return {
    label: typeof label === 'string' && label.trim() ? label.trim() : '共有リンク（URL）',
    hint: typeof hint === 'string' && hint.trim() ? hint.trim() : null,
  } satisfies LinkAnswerConfig;
}

/** 提出できるURLか。だめなら理由を返す（一時保存では確かめない）。 */
export function linkAnswerProblem(value: string): string | null {
  const text = value.trim();
  if (!text) return '共有リンクを入力してください';
  if (text.length > LINK_ANSWER_MAX_LENGTH) return 'リンクが長すぎます';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return '「https://」から始まるリンクを貼り付けてください';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return '「https://」から始まるリンクを貼り付けてください';
  }
  return null;
}

/** 画面にリンクとして出してよいURLか（http/https のみ。javascript: などは文字のまま出す）。 */
export function safeLinkHref(value: string | null | undefined): string | null {
  if (!value) return null;
  return linkAnswerProblem(value) === null ? value.trim() : null;
}
