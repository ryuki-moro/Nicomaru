'use client';

/**
 * K04 案件変更フォーム（4-3 K04）。
 *
 * K03 と同一項目（登録済み値を初期表示。案件番号は変更不可）に「担当プランナー」を加える。
 * 挙式日またはプラン種別を変更した場合は、確定前に差分確認ダイアログを表示する（6-6-2）。
 *   - 期限が変わる宿題と新旧の期限
 *   - プラン変更で追加される宿題
 *   - 対応不要（waived）になる宿題
 *
 * PATCH は confirmed:true を受け取るまで書き込みを行わず、差分だけを返す。
 * つまり「1回目の送信＝プレビュー取得」「2回目の送信＝適用」であり、
 * 画面に出した差分とDBへ適用される内容が必ず一致する。
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import { Modal } from '@/components/ui/Modal';
import { api, handleApiError } from '@/lib/api/client';
import { preferredScrollBehavior } from '@/lib/motion';
import {
  CONTACT_CHANNEL_LABEL,
  INPUT_LIMITS,
  PARTNER_ROLES,
  PARTNER_ROLE_LABEL,
  SENDABLE_CHANNELS,
  type ContactChannel,
  type PartnerRole,
} from '@/lib/constants';
import { formatDate } from '@/lib/format';

import { caseUpdatedHref } from '../../caseListLinks';

export interface CaseEditInitial {
  weddingDate: string;
  weddingTime: string;
  groomName: string;
  brideName: string;
  contactEmail: string;
  primaryContact: PartnerRole;
  contactChannel: ContactChannel;
  guestCount: string;
  planTypeId: string;
  /** 会場（#412）。未設定は空文字 */
  hallId: string;
  primaryPlannerId: string;
}

/** 画面上の並び順。id は各入力欄の id と同じ */
const FIELD_ORDER: (keyof CaseEditInitial)[] = [
  'weddingDate',
  'weddingTime',
  'groomName',
  'brideName',
  'primaryContact',
  'contactEmail',
  'contactChannel',
  'guestCount',
  'planTypeId',
  'hallId',
  'primaryPlannerId',
];

interface PlanChangePreview {
  weddingDate: string;
  planChanged: boolean;
  dueChanges: { id: string; title: string; from: string; to: string }[];
  waived: { id: string; title: string }[];
  added: { taskTemplateId: string; title: string; dueDate: string }[];
}

interface PatchResponse {
  applied: boolean;
  preview?: PlanChangePreview;
}

interface Props {
  caseId: string;
  caseCode: string;
  /** 保存・キャンセル後に戻る案件詳細。一覧の検索条件を載せて渡す（#394） */
  detailHref: string;
  initial: CaseEditInitial;
  plans: { id: string; name: string }[];
  /** 自式場の会場（利用中のものと、設定済みのもの） */
  halls: { id: string; name: string }[];
  /** 自式場の planner 一覧。admin 以外には渡さない（担当プランナーの変更は admin のみ） */
  planners: { id: string; displayName: string }[] | null;
}

export function CaseEditForm({
  caseId,
  caseCode,
  detailHref,
  initial,
  plans,
  halls,
  planners,
}: Props) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [submitting, setSubmitting] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<PlanChangePreview | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const updateButtonRef = useRef<HTMLButtonElement>(null);

  // 画面は読み込み中の仮表示から段階的に描かれ、操作できるようになる前に入力されることがある。
  // その入力は state に入らず、未変更として送られてしまうため、操作可能になった時点の値を取り込む。
  useEffect(() => {
    const typed: Partial<CaseEditInitial> = {};
    for (const field of FIELD_ORDER) {
      const el = document.getElementById(field) as HTMLInputElement | HTMLSelectElement | null;
      if (el && el.value !== initial[field]) Object.assign(typed, { [field]: el.value });
    }
    // 画面の外(DOM)の値を一度だけ取り込む同期で、派生した状態ではない
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (Object.keys(typed).length) setForm((prev) => ({ ...prev, ...typed }));
  }, [initial]);

  useEffect(() => {
    const firstInvalid = FIELD_ORDER.find((field) => fieldErrors[field]);
    if (!firstInvalid) return;
    const input = document.getElementById(firstInvalid);
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: 'center', behavior: preferredScrollBehavior() });
  }, [fieldErrors]);

  const fieldA11y = (field: string, helpId?: string) => {
    const invalid = Boolean(fieldErrors[field]);
    return {
      'aria-invalid': invalid || undefined,
      'aria-describedby':
        [helpId, invalid ? `${field}-error` : undefined].filter(Boolean).join(' ') || undefined,
    };
  };

  const update = <K extends keyof CaseEditInitial>(key: K, value: CaseEditInitial[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  /** 変更があった項目だけを送る。未変更の項目を送らないことで、DB側の部分更新と一致させる。 */
  function buildPayload(confirmed: boolean) {
    const payload: Record<string, unknown> = { confirmed };
    if (form.weddingDate !== initial.weddingDate) payload.weddingDate = form.weddingDate;
    if (form.weddingTime !== initial.weddingTime) {
      payload.weddingTime = form.weddingTime === '' ? null : form.weddingTime;
    }
    if (form.groomName !== initial.groomName) payload.groomName = form.groomName;
    if (form.brideName !== initial.brideName) payload.brideName = form.brideName;
    if (form.contactEmail !== initial.contactEmail) payload.contactEmail = form.contactEmail;
    if (form.primaryContact !== initial.primaryContact)
      payload.primaryContact = form.primaryContact;
    if (form.contactChannel !== initial.contactChannel)
      payload.contactChannel = form.contactChannel;
    if (form.guestCount !== initial.guestCount) {
      payload.guestCount = form.guestCount === '' ? null : Number(form.guestCount);
    }
    if (form.planTypeId !== initial.planTypeId) payload.planTypeId = form.planTypeId;
    if (form.hallId !== initial.hallId) payload.hallId = form.hallId === '' ? null : form.hallId;
    if (planners && form.primaryPlannerId !== initial.primaryPlannerId) {
      payload.primaryPlannerId = form.primaryPlannerId;
    }
    return payload;
  }

  async function submit(confirmed: boolean) {
    if (submitting) return;
    setSubmitting(true);
    setSummary(null);
    setFieldErrors({});

    try {
      const result = await api.patch<PatchResponse>(
        `/api/cases/${caseId}`,
        buildPayload(confirmed),
      );
      if (!result.applied && result.preview) {
        setPreview(result.preview);
        return;
      }
      // 保存できたことを詳細の見出し付近で一度だけ知らせる（#395、CaseUpdatedNotice）
      // 直後に router.refresh() を呼ぶと、詳細の読み込みが遅いときに編集画面の再取得が遷移を打ち消す。
      // 動的な詳細ページは遷移のたびにサーバーから取り直すため、refresh は要らない。
      router.push(caseUpdatedHref(detailHref));
    } catch (error) {
      setPreview(null);
      // 4-3 エラー表示規約: 権限エラー・不存在は P04 へ遷移する
      handleApiError(error, router, {
        onSummary: setSummary,
        onFieldErrors: setFieldErrors,
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <form
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(false);
        }}
        className="space-y-4"
        noValidate
      >
        <ErrorSummary message={summary} />

        <div className="card space-y-3">
          <div>
            <span className="field-label">案件番号</span>
            <p className="text-body">{caseCode}（変更できません）</p>
          </div>

          <div>
            <label htmlFor="weddingDate" className="field-label">
              挙式日（必須）
            </label>
            <input
              id="weddingDate"
              type="date"
              className="field"
              value={form.weddingDate}
              onChange={(e) => update('weddingDate', e.target.value)}
              {...fieldA11y('weddingDate')}
              required
            />
            <FieldError id="weddingDate-error" message={fieldErrors.weddingDate} />
          </div>

          <div>
            <label htmlFor="weddingTime" className="field-label">
              挙式開始時刻（任意）
            </label>
            <input
              id="weddingTime"
              type="time"
              className="field"
              value={form.weddingTime}
              onChange={(e) => update('weddingTime', e.target.value)}
              {...fieldA11y('weddingTime')}
            />
            <FieldError id="weddingTime-error" message={fieldErrors.weddingTime} />
          </div>

          <div>
            <label htmlFor="groomName" className="field-label">
              新郎氏名（必須）
            </label>
            <input
              id="groomName"
              className="field"
              maxLength={INPUT_LIMITS.shortText}
              value={form.groomName}
              onChange={(e) => update('groomName', e.target.value)}
              {...fieldA11y('groomName')}
              required
            />
            <FieldError id="groomName-error" message={fieldErrors.groomName} />
          </div>

          <div>
            <label htmlFor="brideName" className="field-label">
              新婦氏名（必須）
            </label>
            <input
              id="brideName"
              className="field"
              maxLength={INPUT_LIMITS.shortText}
              value={form.brideName}
              onChange={(e) => update('brideName', e.target.value)}
              {...fieldA11y('brideName')}
              required
            />
            <FieldError id="brideName-error" message={fieldErrors.brideName} />
          </div>

          <div>
            <label htmlFor="primaryContact" className="field-label">
              主連絡先（必須）
            </label>
            <select
              id="primaryContact"
              className="field"
              value={form.primaryContact}
              onChange={(e) => update('primaryContact', e.target.value as PartnerRole)}
              {...fieldA11y('primaryContact')}
            >
              {PARTNER_ROLES.map((role) => (
                <option key={role} value={role}>
                  {PARTNER_ROLE_LABEL[role]}
                </option>
              ))}
            </select>
            <FieldError id="primaryContact-error" message={fieldErrors.primaryContact} />
          </div>

          <div>
            <label htmlFor="contactEmail" className="field-label">
              連絡先（メール・必須）
            </label>
            <input
              id="contactEmail"
              type="email"
              className="field"
              value={form.contactEmail}
              onChange={(e) => update('contactEmail', e.target.value)}
              {...fieldA11y('contactEmail')}
              required
            />
            <FieldError id="contactEmail-error" message={fieldErrors.contactEmail} />
          </div>

          <div>
            <label htmlFor="contactChannel" className="field-label">
              連絡手段（必須）
            </label>
            <select
              id="contactChannel"
              className="field"
              value={form.contactChannel}
              onChange={(e) => update('contactChannel', e.target.value as ContactChannel)}
              {...fieldA11y('contactChannel')}
            >
              {SENDABLE_CHANNELS.map((channel) => (
                <option key={channel} value={channel}>
                  {CONTACT_CHANNEL_LABEL[channel]}
                </option>
              ))}
            </select>
            <FieldError id="contactChannel-error" message={fieldErrors.contactChannel} />
          </div>

          <div>
            <label htmlFor="guestCount" className="field-label">
              人数（任意）
            </label>
            <input
              id="guestCount"
              type="number"
              min={0}
              step={1}
              className="field"
              value={form.guestCount}
              onChange={(e) => update('guestCount', e.target.value)}
              {...fieldA11y('guestCount')}
            />
            <FieldError id="guestCount-error" message={fieldErrors.guestCount} />
          </div>

          <div>
            <label htmlFor="planTypeId" className="field-label">
              プラン種別（必須）
            </label>
            <select
              id="planTypeId"
              className="field"
              value={form.planTypeId}
              onChange={(e) => update('planTypeId', e.target.value)}
              {...fieldA11y('planTypeId')}
              required
            >
              <option value="">選択してください</option>
              {plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                </option>
              ))}
            </select>
            <FieldError id="planTypeId-error" message={fieldErrors.planTypeId} />
          </div>

          <div>
            <label htmlFor="hallId" className="field-label">
              会場（任意）
            </label>
            <select
              id="hallId"
              className="field"
              value={form.hallId}
              onChange={(e) => update('hallId', e.target.value)}
              {...fieldA11y('hallId', 'hallId-help')}
            >
              <option value="">未設定</option>
              {halls.map((hall) => (
                <option key={hall.id} value={hall.id}>
                  {hall.name}
                </option>
              ))}
            </select>
            <p id="hallId-help" className="mt-1 text-label text-text-muted">
              席次の会場図が、会場の幅と奥行きの比率で表示されます。
            </p>
            <FieldError id="hallId-error" message={fieldErrors.hallId} />
          </div>

          {planners && (
            <div>
              <label htmlFor="primaryPlannerId" className="field-label">
                担当プランナー
              </label>
              <select
                id="primaryPlannerId"
                className="field"
                value={form.primaryPlannerId}
                onChange={(e) => update('primaryPlannerId', e.target.value)}
                {...fieldA11y('primaryPlannerId')}
              >
                {planners.map((planner) => (
                  <option key={planner.id} value={planner.id}>
                    {planner.displayName}
                  </option>
                ))}
              </select>
              <FieldError id="primaryPlannerId-error" message={fieldErrors.primaryPlannerId} />
            </div>
          )}
        </div>

        <div className="flex gap-3">
          <button ref={updateButtonRef} type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? '確認しています…' : '更新する'}
          </button>
          <Link href={detailHref} className="btn-secondary text-center">
            キャンセル
          </Link>
        </div>
      </form>

      {/* 開閉・Esc・フォーカス移動は共通モーダル（Modal）にそろえる（Issue #206） */}
      <Modal
        open={preview !== null}
        labelledBy="case-diff-title"
        busy={submitting}
        onClose={() => setPreview(null)}
        initialFocusRef={cancelButtonRef}
        returnFocusRef={updateButtonRef}
      >
        {preview && (
          <>
            <h2 id="case-diff-title" className="section-head">
              変更内容の確認
            </h2>
            <p className="text-body text-text-secondary">
              挙式日{preview.planChanged ? '・プラン種別' : ''}
              の変更にともない、やることの内容が次のように変わります。
            </p>

            <section>
              <h3 className="text-body font-medium">
                期限が変わるやること（{preview.dueChanges.length}件）
              </h3>
              {preview.dueChanges.length === 0 ? (
                <p className="text-label text-text-muted">ありません。</p>
              ) : (
                <ul className="text-body">
                  {preview.dueChanges.map((change) => (
                    <li
                      key={change.id}
                      className="flex justify-between gap-3 border-b border-border-light py-1"
                    >
                      <span>{change.title}</span>
                      <span className="text-text-muted">
                        {formatDate(change.from)} → {formatDate(change.to)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="text-body font-medium">
                追加されるやること（{preview.added.length}件）
              </h3>
              {preview.added.length === 0 ? (
                <p className="text-label text-text-muted">ありません。</p>
              ) : (
                <ul className="text-body">
                  {preview.added.map((task) => (
                    <li
                      key={task.taskTemplateId}
                      className="flex justify-between gap-3 border-b border-border-light py-1"
                    >
                      <span>{task.title}</span>
                      <span className="text-text-muted">{formatDate(task.dueDate)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="text-body font-medium">
                対応不要になるやること（{preview.waived.length}件）
              </h3>
              {preview.waived.length === 0 ? (
                <p className="text-label text-text-muted">ありません。</p>
              ) : (
                <ul className="text-body">
                  {preview.waived.map((task) => (
                    <li key={task.id} className="border-b border-border-light py-1">
                      {task.title}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-label text-text-muted">
                対応不要にしたやることは削除されず、マイページでは「対応不要」と表示されます。
              </p>
            </section>

            <div className="flex gap-3">
              <button
                type="button"
                className="btn-primary"
                disabled={submitting}
                onClick={() => void submit(true)}
              >
                この内容で更新する
              </button>
              <button
                type="button"
                className="btn-secondary"
                ref={cancelButtonRef}
                onClick={() => setPreview(null)}
                disabled={submitting}
              >
                やめる
              </button>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}
