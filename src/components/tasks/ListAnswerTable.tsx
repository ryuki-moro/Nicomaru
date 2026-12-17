/**
 * リスト入力シートの回答を表で見せる（D02 提出物確認・M03 確認済みの表示）。
 */
import type { ListSheetConfig, ListSheetRow } from '@/lib/list-sheet';

export function ListAnswerTable({
  rows,
  config,
}: {
  rows: readonly ListSheetRow[];
  config: ListSheetConfig;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-body">
          <caption className="sr-only">{config.itemLabel}の一覧</caption>
          <thead>
            <tr className="border-b border-border-light text-label text-text-muted">
              <th scope="col" className="w-10 py-2 pr-2 font-medium">
                #
              </th>
              {config.columns.map((col) => (
                <th key={col.name} scope="col" className="py-2 pr-3 font-medium">
                  {col.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} className="border-b border-border-light align-top">
                <th scope="row" className="py-2 pr-2 font-medium text-text-muted">
                  {index + 1}
                </th>
                {config.columns.map((col) => (
                  <td key={col.name} className="py-2 pr-3 text-text-primary">
                    {row[col.name]?.trim() || <span className="text-text-muted">—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-label text-text-muted">合計 {rows.length}件</p>
    </div>
  );
}
