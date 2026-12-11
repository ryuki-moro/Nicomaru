/**
 * 案件検索（K01）の一致判定。
 * 全角半角・大文字小文字・空白の有無・姓名の並びの違いを吸収する。
 */
const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** 検索語を空白で分けた全ての語が、案件番号か氏名に含まれれば一致。空の検索語は全件一致。 */
export function caseMatchesKeyword(
  keyword: string,
  caseCode: string,
  names: readonly string[],
): boolean {
  const words = keyword.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  // 氏名は「姓名」と「名姓」の両方を探す対象にする（空白なしで「美咲青木」と打たれても見つかる）
  const target = [
    caseCode,
    ...names.flatMap((name) => [name, name.trim().split(/\s+/).reverse().join(' ')]),
  ]
    .map(fold)
    .join('/');
  return words.every((word) => target.includes(word));
}
