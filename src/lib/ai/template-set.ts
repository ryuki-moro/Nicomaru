/**
 * 宿題テンプレートセット案（9-10、Issue #329）。
 *
 * 新しいプラン種別を作るとき、登録済みの宿題テンプレート（F-5-1〜F-5-3）から割当の案を出す。
 * template-draft.ts（不足している項目の新規案）とは別物で、ここは「既存テンプレートの選び方」だけを返す。
 * 案は画面で管理者が取捨選択してから、既存の保存導線（savePlanTypeD1）で保存する。ここでは保存しない。
 */

export interface TemplateChoiceLike {
  id: string;
  name: string;
  dueOffsetDays: number;
  active: boolean;
}

export interface TemplateSetPick {
  taskTemplateId: string;
  displayOrder: number;
}

/**
 * 利用中のテンプレートを、挙式から遠い順（逆算日数が大きい順）に並べて案にする。
 * 同じ逆算日数は名前順。表示順は 0 からの連番。
 */
export function buildTemplateSetDraft(templates: readonly TemplateChoiceLike[]): TemplateSetPick[] {
  return templates
    .filter((t) => t.active)
    .sort((a, b) => b.dueOffsetDays - a.dueOffsetDays || a.name.localeCompare(b.name, 'ja'))
    .map((t, i) => ({ taskTemplateId: t.id, displayOrder: i }));
}

/**
 * 案から、登録済みで利用中のテンプレートに無い id を落とす。
 * 将来 LLM の出力を案に使っても、存在しないテンプレートが画面や保存に流れないようにする関所。
 */
export function keepExistingTemplates(
  picks: readonly TemplateSetPick[],
  templates: readonly TemplateChoiceLike[],
): TemplateSetPick[] {
  const known = new Set(templates.filter((t) => t.active).map((t) => t.id));
  const seen = new Set<string>();
  return picks.filter((p) => {
    if (!known.has(p.taskTemplateId) || seen.has(p.taskTemplateId)) return false;
    seen.add(p.taskTemplateId);
    return true;
  });
}
