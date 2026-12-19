'use client';

/**
 * 演出の確認（スタッフ向け、#417）。提出されたピンを会場図と360度写真で見て、確定するか
 * コメント付きで修正をお願いする。結果はアプリ内通知とチャットで新郎新婦へ届く（席次と同じ）。
 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { HallMap } from '@/components/seating/HallMap';
import { StagePanorama } from '@/components/stage/StagePanorama';
import { ErrorSummary } from '@/components/ui/ErrorSummary';
import { ApiCallError, api, handleApiError } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format';
import type { PanoramaTourData } from '@/lib/d1/panoramas';
import type { HallSize } from '@/lib/seating/layout';
import { STAGE_PIN_KIND_LABEL, STAGE_PIN_MARK, type StagePlan } from '@/lib/stage';
import { StageRoutes } from './StageRoutes';

interface Props {
  caseId: string;
  plan: StagePlan;
  hallSize: HallSize;
  tour: PanoramaTourData | null;
  /** アーカイブ済みの案件では false（閲覧のみ） */
  editable: boolean;
  /** チャットの参照から開いたときのピン。そのピンを選んだ状態で出す */
  initialPinId?: string | null;
}

const STATUS_BADGE: Record<StagePlan['status'], { label: string; cls: string }> = {
  draft: { label: '作成中（未提出）', cls: 'badge-neutral' },
  submitted: { label: '提出済み（確認待ち）', cls: 'badge-warning' },
  approved: { label: '確定済み', cls: 'badge-success' },
  returned: { label: '修正のお願い済み', cls: 'badge-danger' },
};

export function StagePlanReview({
  caseId,
  plan,
  hallSize,
  tour,
  editable,
  initialPinId = null,
}: Props) {
  const router = useRouter();
  const linkedPinId = plan.pins.some((p) => p.id === initialPinId) ? initialPinId : null;
  const [selectedId, setSelectedId] = useState<string | null>(linkedPinId);
  const [feedback, setFeedback] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badge = STATUS_BADGE[plan.status];
  const canReview = editable && plan.status === 'submitted';

  const review = async (decision: 'approved' | 'returned') => {
    if (decision === 'returned' && !feedback.trim()) {
      setError('修正のお願いには、直してほしい内容を入力してください');
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.post(`/api/cases/${caseId}/stage-plan/review`, {
        decision,
        feedback: feedback.trim() ? feedback.trim() : null,
        version: plan.version,
      });
      setFeedback('');
      router.refresh();
    } catch (cause) {
      if (cause instanceof ApiCallError && cause.status === 409) {
        setError('新郎新婦が内容を変えました。画面を読み込み直してから確認してください');
      } else {
        handleApiError(cause, router, { onSummary: setError });
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
        {plan.submittedAt && (
          <span className="text-caption text-text-secondary">
            提出: {formatDateTime(plan.submittedAt)}
          </span>
        )}
      </div>
      {plan.status === 'returned' && plan.feedback && (
        <div role="status" className="banner-error">
          <span>修正のお願い: {plan.feedback}</span>
        </div>
      )}
      {plan.status === 'approved' && plan.feedback && (
        <p className="text-label text-text-secondary">プランナーからの連絡: {plan.feedback}</p>
      )}

      {plan.pins.length === 0 ? (
        <p className="text-label text-text-secondary">新郎新婦はまだピンを置いていません。</p>
      ) : (
        <>
          <HallMap
            hall={hallSize.hallShape}
            hallSize={hallSize}
            tables={plan.pins.map((p) => ({
              key: p.id,
              name: p.label,
              capacity: 0,
              shape: 'round' as const,
              scale: 0.45,
              x: p.x,
              y: p.y,
            }))}
            selectedKey={selectedId}
            editable={false}
            onSelect={setSelectedId}
            describe={(t) => {
              const pin = plan.pins.find((p) => p.id === t.key)!;
              return `${STAGE_PIN_KIND_LABEL[pin.kind]}「${pin.label}」`;
            }}
            renderBody={(t) => (
              <span className="text-[13px] font-bold">
                {STAGE_PIN_MARK[plan.pins.find((p) => p.id === t.key)!.kind]}
              </span>
            )}
            underlay={<StageRoutes pins={plan.pins} selectedId={selectedId} />}
          />
          <ul className="flex flex-col gap-1">
            {plan.pins.map((p) => (
              <li key={p.id} className="text-label">
                <strong>
                  {STAGE_PIN_KIND_LABEL[p.kind]}「{p.label}」
                </strong>
                {p.heightM !== null && `（高さ${p.heightM}m）`}
                {p.note && <span className="whitespace-pre-wrap break-all">: {p.note}</span>}
              </li>
            ))}
          </ul>
          {tour && (
            <StagePanorama
              tour={tour}
              pins={plan.pins}
              selectedId={selectedId}
              focusId={linkedPinId}
              onSelect={setSelectedId}
            />
          )}
        </>
      )}

      {canReview && (
        <div className="flex flex-col gap-2">
          <ErrorSummary message={error} />
          <label className="field-label" htmlFor="stage-review-feedback">
            新郎新婦への連絡（修正をお願いするときは必須）
          </label>
          <textarea
            id="stage-review-feedback"
            className="field"
            rows={3}
            maxLength={1000}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            placeholder="例: スクリーンは高砂の右側に寄せてください"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary w-auto px-5"
              disabled={pending}
              onClick={() => review('approved')}
            >
              確定する
            </button>
            <button
              type="button"
              className="btn-secondary w-auto px-5"
              disabled={pending}
              onClick={() => review('returned')}
            >
              修正をお願いする
            </button>
          </div>
        </div>
      )}
      {!canReview && error && <ErrorSummary message={error} />}
    </div>
  );
}
