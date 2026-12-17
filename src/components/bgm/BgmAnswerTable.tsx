/**
 * BGMシートの回答を「シーン｜曲」の表で見せる（D02 提出物確認）。
 * 音響シートへそのまま書き写せるよう、進行順に並べ、おまかせ・未定は文字で区別する。
 */
import {
  planLimitLabel,
  planOf,
  songCount,
  type BgmAnswer,
  type BgmSheetConfig,
} from '@/lib/bgm-sheet';

export function BgmAnswerTable({ answer, config }: { answer: BgmAnswer; config: BgmSheetConfig }) {
  const plan = planOf(config, answer.plan);
  const allOmakase = plan?.maxSongs === 0;
  return (
    <div className="flex flex-col gap-2">
      {config.plans.length > 0 && (
        <p className="text-base text-text-primary">
          <span className="font-bold">BGMプラン：</span>
          {answer.plan ?? '未選択'}
          {plan && (
            <span className="ml-2 text-label text-text-muted">（{planLimitLabel(plan)}）</span>
          )}
        </p>
      )}
      <table className="w-full text-left text-body">
        <caption className="sr-only">シーンごとの曲</caption>
        <thead>
          <tr className="border-b border-border-light text-label text-text-muted">
            <th scope="col" className="py-2 pr-3 font-medium">
              シーン
            </th>
            <th scope="col" className="py-2 font-medium">
              曲
            </th>
          </tr>
        </thead>
        <tbody>
          {answer.picks.map((pick) => (
            <tr key={pick.scene} className="border-b border-border-light align-top">
              <th scope="row" className="whitespace-nowrap py-2 pr-3 font-medium text-text-primary">
                {pick.scene}
              </th>
              <td className="py-2">
                {allOmakase || pick.mode === 'omakase' ? (
                  <span className="badge-neutral">おまかせ</span>
                ) : pick.mode === 'song' ? (
                  <span className="text-text-primary">
                    {pick.title}
                    {pick.artist && <span className="text-text-muted">／{pick.artist}</span>}
                  </span>
                ) : (
                  <span className="badge-warning">未定</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!allOmakase && (
        <p className="text-label text-text-muted">
          指定 {songCount(answer)}曲・おまかせ{' '}
          {answer.picks.filter((p) => p.mode === 'omakase').length}
          シーン・未定 {answer.picks.filter((p) => p.mode === 'undecided').length}シーン
        </p>
      )}
    </div>
  );
}
