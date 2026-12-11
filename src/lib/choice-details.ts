import { safeLinkHref } from '@/lib/link-answer';

/**
 * 選択肢ごとの中身（options.choiceDetails）。
 *
 * 料理コースや引出物は、名前（「スタンダード」「カタログギフトA」）だけでは何が出るのか分からず、
 * 新郎新婦はパンフレットや口頭の説明を頼りに選んでいた。選択肢ごとに内容の説明と、
 * カタログなどの外部ページへのリンクを持たせ、選ぶ画面と確認する画面に出す。
 *
 * options の形: `{ choices: string[]; choiceDetails?: { [選択肢]: { description?: string; url?: string } } }`
 *   - description: 内容（品目・価格など）。改行して書ける
 *   - url: カタログなど詳しい内容のページ（http/https のみ）
 * choices にない選択肢の説明は無視する（選択肢の名前を変えたら説明も付け直す）。
 */
export interface ChoiceDetail {
  description: string | null;
  url: string | null;
}

export const CHOICE_DETAIL_MAX_LENGTH = 500;

export function choiceDetailsOf(
  options: Record<string, unknown> | null | undefined,
  choices: readonly string[],
): Record<string, ChoiceDetail> {
  const raw = options?.choiceDetails;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, ChoiceDetail> = {};
  for (const choice of choices) {
    const entry = Object.prototype.hasOwnProperty.call(raw, choice)
      ? (raw as Record<string, unknown>)[choice]
      : null;
    if (!entry || typeof entry !== 'object') continue;
    const { description, url } = entry as { description?: unknown; url?: unknown };
    const detail: ChoiceDetail = {
      description:
        typeof description === 'string' && description.trim() ? description.trim() : null,
      url: typeof url === 'string' ? safeLinkHref(url) : null,
    };
    if (detail.description || detail.url) result[choice] = detail;
  }
  return result;
}

/** 保存用に、空の項目と choices にない選択肢を落とす。 */
export function compactChoiceDetails(
  details: Record<string, { description?: string; url?: string }>,
  choices: readonly string[],
): Record<string, { description?: string; url?: string }> {
  const result: Record<string, { description?: string; url?: string }> = {};
  for (const choice of choices) {
    const description = details[choice]?.description?.trim() ?? '';
    const url = details[choice]?.url?.trim() ?? '';
    if (!description && !url) continue;
    result[choice] = {
      ...(description ? { description } : {}),
      ...(url ? { url } : {}),
    };
  }
  return result;
}
