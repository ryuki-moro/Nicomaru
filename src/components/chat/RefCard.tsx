/** メッセージに添付された やること・ゲスト・席次・演出ピン のカード。押すと該当の画面へ移る。 */
import Link from '@/components/Link';

import { TASK_STATUS_LABEL, type TaskStatus } from '@/lib/constants';
import type { RefView } from '@/lib/d1/messages';

const TYPE_LABEL = {
  task: 'やること',
  guest: 'ゲスト',
  seating: '席次',
  stage_pin: '目印',
} as const;
const SEATING_STATUS_LABEL: Record<string, string> = {
  draft: '作成中',
  submitted: '提出済',
  approved: '確定',
  returned: '修正依頼中',
};

function statusLabel(ref: RefView): string | null {
  if (!ref.status) return null;
  if (ref.type === 'task') return TASK_STATUS_LABEL[ref.status as TaskStatus] ?? null;
  // 演出ピンは案件の演出（stage_plans）の状態。席次と同じ4つ
  if (ref.type === 'seating' || ref.type === 'stage_pin')
    return SEATING_STATUS_LABEL[ref.status] ?? null;
  return null;
}

export function RefCard({ item: view }: { item: RefView }) {
  const status = statusLabel(view);
  const body = (
    <>
      <span className="text-label text-text-muted">{TYPE_LABEL[view.type]}</span>
      <span className="block break-words text-body font-bold">
        {view.title ?? (view.type === 'stage_pin' ? '削除された目印' : '表示できない項目')}
      </span>
      {status && <span className="text-caption text-text-muted">{status}</span>}
    </>
  );
  const base = 'block rounded-card border border-border-light bg-surface px-3 py-2 text-left';
  // 題名もリンクも出さない（権限がないか、消えた項目）。
  // 演出ピンは案件に入れる人なら必ず見えるので、引けなければ消されたピン
  if (!view.title || !view.href)
    return (
      <span className={`${base} text-text-muted`} data-ref-unavailable>
        {body}
      </span>
    );
  return (
    <Link href={view.href} className={`${base} text-text-primary hover:bg-field-filled-bg`}>
      {body}
    </Link>
  );
}
