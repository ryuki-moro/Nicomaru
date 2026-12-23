'use client';

/**
 * K02 宿題一覧セクション（機能5-5。planner／admin のみ）。
 *
 * 正本: 基本設計書 Version 1.2 4-3 K02。
 *   - 宿題行ごとに「期限を変更」「対応不要にする（waived）」（普段は「変更」1つに畳む。TaskRowActions）
 *   - 「宿題を追加」の入力項目は T02（表4-17）と同一。ただし逆算日数ではなく期限を直接指定し、
 *     task_template_id は NULL、display_order は既存の最大値+1（採番はDB側）
 *   - couple には本セクションの操作を表示しない（画面の出し分けは K02 ページ側の責務）
 *
 * 状態の表示名は表6-9 を唯一の対応表とする。waived は「対応不要」と表示する。
 */
import Link from '@/components/Link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { FileOpenButton } from '@/components/tasks/FileOpenButton';
import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import { TaskStatusBadge } from '@/components/ui/StatusBadge';
import { ApiCallError, api, handleApiError } from '@/lib/api/client';
import {
  ALLOWED_FILE_TYPES,
  IMPORTANCE_LABEL,
  IMPORTANCE_LEVELS,
  INPUT_LIMITS,
  SUBMISSION_FORMATS,
  SUBMISSION_FORMAT_LABEL,
  type AllowedFileType,
  type Importance,
  type SubmissionFormat,
  type TaskStatus,
} from '@/lib/constants';
import { formatDate } from '@/lib/format';
import {
  LIST_SHEET_EXAMPLE,
  LIST_SHEET_LIMITS,
  linesToListSheet,
  type ListSheetLines,
} from '@/lib/list-sheet';

export interface CaseTaskRow {
  id: string;
  title: string;
  dueDate: string;
  status: TaskStatus;
  importance: Importance;
  submissionFormat: SubmissionFormat;
  /** 下書きを除く最後の提出の id（提出内容の画面へ移る） */
  submissionId: string | null;
  /** 期限を過ぎていて、まだ確認済み・対応不要になっていない */
  overdue: boolean;
  /**
   * 9-1 の分類ラベル（7-2「画面: D02, K02」）。
   * 一覧では「どの話題の宿題か」を掴むための補助なので、
   * 修正・採用の操作は D02 側に置き、ここは表示だけにする。
   */
  aiLabels: string[];
  /** 新郎新婦に渡すPDF（#875）。やることの画面から開ける */
  attachment: { id: string; name: string } | null;
}

interface Props {
  caseId: string;
  tasks: CaseTaskRow[];
  /** プラン種別が未設定だとテンプレートからの一括割当ができない（6-6-2） */
  hasPlanType: boolean;
  /** アーカイブ済み案件は編集させない（K05／2-5） */
  readOnly: boolean;
}

/**
 * 「対応不要にする／解除」を出してよい状態。
 *
 * 提出済み・不備あり・確認済みの宿題に waived を付けて解除すると not_started へ戻り、
 * 確認実績（confirmed_by／confirmed_at）と噛み合わない行が残る。
 * DB 側でも update_case_task が同じ条件で弾く（20260828001100_task_state_guards.sql）。
 * 画面はその条件を先回りして、押せない操作をそもそも見せない（6-6-2 の一括経路と同条件）。
 */
const WAIVABLE_STATUSES: readonly TaskStatus[] = ['not_started', 'waived'];

const emptyDraft = {
  title: '',
  description: '',
  submissionFormat: 'text' as SubmissionFormat,
  allowedFileTypes: [] as AllowedFileType[],
  choices: '',
  useListSheet: false,
  listLines: {
    itemLabel: '',
    columns: '',
    maxRows: String(LIST_SHEET_LIMITS.defaultMaxRows),
  } as ListSheetLines,
  importance: 'normal' as Importance,
  isRequired: true,
  dueDate: '',
};

export function TaskSection({ caseId, tasks, hasPlanType, readOnly }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDate, setEditingDate] = useState('');
  /** 「対応不要にしますか？」をその場で出している行。window.confirm は E2E で扱いにくいので使わない */
  const [confirmingWaiveId, setConfirmingWaiveId] = useState<string | null>(null);
  /** 行の「変更」を開いて、その行の操作を並べている行（同時に開くのは1行だけ） */
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  /** 操作を閉じたあと、フォーカスを「変更」ボタンへ戻す行（docs/ui-review/p2 のフォーカス迷子対策） */
  const [returnFocusId, setReturnFocusId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  function closeAll() {
    setOpenMenuId(null);
    setEditingId(null);
    setConfirmingWaiveId(null);
    setReturnFocusId(null);
  }
  const [draft, setDraft] = useState(emptyDraft);

  function fail(error: unknown, fallback: string) {
    // 4-3 エラー表示規約: 権限エラー・不存在は P04 へ遷移する。
    // 例えば admin が K05 で案件をアーカイブした直後にこの画面から操作すると 404 になる。
    if (
      handleApiError(error, router, {
        onSummary: (message: string) =>
          setSummary(error instanceof ApiCallError ? message : fallback),
        onFieldErrors: setFieldErrors,
      })
    )
      return;
  }

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setSummary(null);
    setNotice(null);
    setFieldErrors({});
    try {
      setNotice(await action());
      router.refresh();
    } catch (error) {
      fail(error, '処理できませんでした。時間をおいてもう一度お試しください。');
    } finally {
      setBusy(false);
    }
  }

  const assignTasks = () =>
    run(async () => {
      const result = await api.post<{ added: number }>(`/api/cases/${caseId}/assign-tasks`);
      return result.added === 0
        ? '追加するやることはありませんでした。'
        : `やることを${result.added}件追加しました。`;
    });

  const saveDueDate = (taskId: string) =>
    run(async () => {
      await api.patch(`/api/cases/${caseId}/tasks/${taskId}`, { dueDate: editingDate });
      closeAll();
      setReturnFocusId(taskId);
      return '期限を変更しました。';
    });

  const setWaived = (taskId: string, waived: boolean) =>
    run(async () => {
      await api.patch(`/api/cases/${caseId}/tasks/${taskId}`, { waived });
      closeAll();
      setReturnFocusId(taskId);
      return waived
        ? '対応不要に変更しました。同じ行の「変更」→「対応不要を解除」で元に戻せます。'
        : '対応不要を解除しました。';
    });

  const attachPdf = (taskId: string, file: File) =>
    run(async () => {
      const form = new FormData();
      form.append('file', file);
      await api.post(`/api/cases/${caseId}/tasks/${taskId}/attachment`, form);
      closeAll();
      setReturnFocusId(taskId);
      return 'PDFを付けました。新郎新婦はやることの画面から開けます。';
    });

  const detachPdf = (taskId: string) =>
    run(async () => {
      await api.del(`/api/cases/${caseId}/tasks/${taskId}/attachment`);
      closeAll();
      setReturnFocusId(taskId);
      return 'PDFを外しました。';
    });

  const addTask = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const listSheet =
      draft.submissionFormat === 'text' && draft.useListSheet
        ? linesToListSheet(draft.listLines)
        : null;
    if (draft.submissionFormat === 'text' && draft.useListSheet && !listSheet) {
      setFieldErrors({ listSheet: '入力項目を1行以上入力してください' });
      return;
    }
    return run(async () => {
      const choices = draft.choices
        .split('\n')
        .map((choice) => choice.trim())
        .filter((choice) => choice.length > 0);

      await api.post(`/api/cases/${caseId}/tasks`, {
        title: draft.title,
        description: draft.description === '' ? null : draft.description,
        submissionFormat: draft.submissionFormat,
        allowedFileTypes: draft.allowedFileTypes,
        options: draft.submissionFormat === 'select' ? { choices } : listSheet ? { listSheet } : {},
        importance: draft.importance,
        isRequired: draft.isRequired,
        dueDate: draft.dueDate,
      });
      setDraft(emptyDraft);
      setAdding(false);
      return 'やることを追加しました。';
    });
  };

  const toggleFileType = (type: AllowedFileType) =>
    setDraft((prev) => ({
      ...prev,
      allowedFileTypes: prev.allowedFileTypes.includes(type)
        ? prev.allowedFileTypes.filter((t) => t !== type)
        : [...prev.allowedFileTypes, type],
    }));

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-head">やること（{tasks.length}件）</h2>
        {!readOnly && (
          <button
            type="button"
            className="btn-secondary min-h-[44px] w-auto px-4 py-2"
            onClick={() => setAdding((prev) => !prev)}
            disabled={busy}
          >
            {adding ? '追加をやめる' : 'やることを追加'}
          </button>
        )}
      </div>

      <ErrorSummary message={summary} />
      {notice && (
        <div role="status" className="banner-info">
          <span>{notice}</span>
        </div>
      )}

      {tasks.length === 0 && (
        <div className="card space-y-2">
          <p className="text-body text-text-secondary">まだやることが割り当てられていません。</p>
          {!readOnly && hasPlanType && (
            <button type="button" className="btn-primary" onClick={assignTasks} disabled={busy}>
              プランのやることを割り当てる
            </button>
          )}
          {!hasPlanType && (
            <p className="text-label text-text-muted">
              プランが設定されていないため一括割当ができません。案件変更から設定してください。
            </p>
          )}
        </div>
      )}

      {tasks.length > 0 && (
        <div className="table-wrap">
          {/* スマホ幅では1件ずつのカードに組み替え、状態と操作を画面の外に出さない（.table-stack）。
              カードでは「期限・状態」を名前のすぐ下に出すため order で並べ替える（表では効かない） */}
          <table className="table table-stack">
            <thead>
              <tr>
                <th scope="col">やることの名前</th>
                <th scope="col">提出形式</th>
                <th scope="col">重要度</th>
                <th scope="col">期限</th>
                <th scope="col">状態</th>
                {!readOnly && <th scope="col">操作</th>}
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.id}>
                  <td className="stack-full">
                    {task.title}
                    {task.aiLabels.length > 0 && (
                      // 7-1「AIが生成した文面・分類であることを画面上に明示する」。
                      // 一覧では行が詰まるため、見出しの代わりに「AI」を頭に付ける。
                      <span className="mt-1 flex flex-wrap gap-1">
                        {task.aiLabels.map((label) => (
                          <span
                            key={label}
                            className="badge-neutral"
                            title="AIによる分類（要確認）"
                          >
                            AI: {label}
                          </span>
                        ))}
                      </span>
                    )}
                    {task.attachment && (
                      <FileOpenButton fileId={task.attachment.id} fileName={task.attachment.name} />
                    )}
                  </td>
                  <td data-label="提出形式" className="order-2">
                    {SUBMISSION_FORMAT_LABEL[task.submissionFormat]}
                  </td>
                  <td data-label="重要度" className="stack-end order-2">
                    {IMPORTANCE_LABEL[task.importance]}
                  </td>
                  <td data-label="期限" className="order-1">
                    {editingId === task.id ? (
                      <input
                        type="date"
                        className="field"
                        // 「期限を変更」を押した直後に、置き換わった入力欄へフォーカスを移す
                        autoFocus
                        aria-label={`${task.title}の新しい期限`}
                        value={editingDate}
                        onChange={(e) => setEditingDate(e.target.value)}
                      />
                    ) : (
                      <>
                        <span className="block whitespace-nowrap">{formatDate(task.dueDate)}</span>
                        {/* 色だけに頼らず文字でも期限切れを示す */}
                        {task.overdue && (
                          <span className="badge-danger mt-1 whitespace-nowrap">期限切れ</span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="stack-end order-1">
                    <TaskStatusBadge status={task.status} />
                    {/* アーカイブ済みの案件では、行き先の画面が開けないので出さない */}
                    {!readOnly && task.submissionId && (
                      <Link
                        href={`/submissions/${task.submissionId}`}
                        className="mt-1 flex min-h-[44px] items-center font-bold text-link underline"
                      >
                        {task.status === 'submitted' ? '提出物を確認' : '提出内容を見る'}
                      </Link>
                    )}
                  </td>
                  {!readOnly && (
                    <td className="stack-full order-3">
                      <TaskRowActions
                        task={task}
                        busy={busy}
                        mode={
                          editingId === task.id
                            ? 'editing'
                            : confirmingWaiveId === task.id
                              ? 'confirmingWaive'
                              : openMenuId === task.id
                                ? 'menu'
                                : 'closed'
                        }
                        returnFocus={returnFocusId === task.id}
                        editingDate={editingDate}
                        onOpen={() => {
                          closeAll();
                          setOpenMenuId(task.id);
                        }}
                        onClose={() => {
                          closeAll();
                          setReturnFocusId(task.id);
                        }}
                        onEditDue={() => {
                          closeAll();
                          setEditingId(task.id);
                          setEditingDate(task.dueDate);
                        }}
                        onSaveDue={() => saveDueDate(task.id)}
                        onAskWaive={() => {
                          closeAll();
                          setConfirmingWaiveId(task.id);
                        }}
                        onWaive={(waived) => setWaived(task.id, waived)}
                        onAttach={(file) => attachPdf(task.id, file)}
                        onDetach={() => detachPdf(task.id)}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {adding && !readOnly && (
        <form method="post" onSubmit={addTask} className="card space-y-3" noValidate>
          <h3 className="text-body font-medium">やることを追加</h3>

          <div>
            <label htmlFor="task-title" className="field-label">
              やることの名前（必須）
            </label>
            <input
              id="task-title"
              className="field"
              maxLength={INPUT_LIMITS.shortText}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              required
            />
            <FieldError message={fieldErrors.title} />
          </div>

          <div>
            <label htmlFor="task-description" className="field-label">
              説明（任意）
            </label>
            <textarea
              id="task-description"
              className="field"
              rows={3}
              maxLength={INPUT_LIMITS.templateDescription}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
            <FieldError message={fieldErrors.description} />
          </div>

          <div>
            <label htmlFor="task-format" className="field-label">
              提出フォーマット（必須）
            </label>
            <select
              id="task-format"
              className="field"
              value={draft.submissionFormat}
              onChange={(e) =>
                setDraft({ ...draft, submissionFormat: e.target.value as SubmissionFormat })
              }
              required
            >
              {SUBMISSION_FORMATS.map((format) => (
                <option key={format} value={format}>
                  {SUBMISSION_FORMAT_LABEL[format]}
                </option>
              ))}
            </select>
            <FieldError message={fieldErrors.submissionFormat} />
          </div>

          {draft.submissionFormat === 'file' && (
            <fieldset>
              <legend className="field-label">受入画像形式（1つ以上）</legend>
              <div className="flex gap-4">
                {ALLOWED_FILE_TYPES.map((type) => (
                  <label key={type} className="flex items-center gap-1 text-body">
                    <input
                      type="checkbox"
                      checked={draft.allowedFileTypes.includes(type)}
                      onChange={() => toggleFileType(type)}
                    />
                    {type.toUpperCase()}
                  </label>
                ))}
              </div>
              <FieldError message={fieldErrors.allowedFileTypes} />
            </fieldset>
          )}

          {draft.submissionFormat === 'text' && (
            <div className="space-y-2">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={draft.useListSheet}
                  onChange={(e) => setDraft({ ...draft, useListSheet: e.target.checked })}
                />
                リスト入力にする（アプリ内で項目を追加・編集してもらう）
              </label>
              {draft.useListSheet && (
                <div className="space-y-2 rounded-card border border-border-light p-3">
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setDraft({ ...draft, listLines: LIST_SHEET_EXAMPLE })}
                  >
                    定番の例を入れる
                  </button>
                  <div>
                    <label htmlFor="task-list-label" className="field-label">
                      1件の呼び名（任意）
                    </label>
                    <input
                      id="task-list-label"
                      className="field"
                      maxLength={LIST_SHEET_LIMITS.itemLabel}
                      placeholder="項目"
                      value={draft.listLines.itemLabel}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          listLines: { ...draft.listLines, itemLabel: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div>
                    <label htmlFor="task-list-columns" className="field-label">
                      入力項目（1行に1つ。「項目名｜入力例｜必須」）
                    </label>
                    <textarea
                      id="task-list-columns"
                      className="field"
                      rows={4}
                      value={draft.listLines.columns}
                      placeholder={'品目｜例：ウェルカムボード｜必須\n数量｜例：1個｜必須'}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          listLines: { ...draft.listLines, columns: e.target.value },
                        })
                      }
                    />
                    <FieldError message={fieldErrors.listSheet} />
                  </div>
                </div>
              )}
            </div>
          )}

          {draft.submissionFormat === 'select' && (
            <div>
              <label htmlFor="task-choices" className="field-label">
                選択肢（1行に1つ）
              </label>
              <textarea
                id="task-choices"
                className="field"
                rows={4}
                value={draft.choices}
                onChange={(e) => setDraft({ ...draft, choices: e.target.value })}
              />
              <FieldError message={fieldErrors.options} />
            </div>
          )}

          <div>
            <label htmlFor="task-importance" className="field-label">
              重要度
            </label>
            <select
              id="task-importance"
              className="field"
              value={draft.importance}
              onChange={(e) => setDraft({ ...draft, importance: e.target.value as Importance })}
            >
              {IMPORTANCE_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {IMPORTANCE_LABEL[level]}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2 text-body">
            <input
              type="checkbox"
              checked={draft.isRequired}
              onChange={(e) => setDraft({ ...draft, isRequired: e.target.checked })}
            />
            必須提出物にする
          </label>

          <div>
            <label htmlFor="task-due" className="field-label">
              期限（必須）
            </label>
            <input
              id="task-due"
              type="date"
              className="field"
              value={draft.dueDate}
              onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
              required
            />
            <FieldError message={fieldErrors.dueDate} />
          </div>

          <button type="submit" className="btn-primary" disabled={busy}>
            追加する
          </button>
        </form>
      )}
    </section>
  );
}

/**
 * やること1行ぶんの操作（docs/ui-review/info-load 中-3）。
 *
 * 全行に「期限を変更」と赤枠の「対応不要にする」を並べると、表を読む視線がボタン列に引っ張られ、
 * 赤が期限切れ・不備ありの色と競合する。そこで普段は中立色の「変更」1つだけを出し、
 * 押した行でだけ操作を並べる。赤（注意色）は「対応不要にしますか？」の確認の段だけに使う。
 *
 * ボタンが置き換わるたびにフォーカスが body へ落ちないよう、出てきた要素へフォーカスを移し、
 * 閉じたら「変更」へ戻す（docs/ui-review/p2）。
 */
function TaskRowActions({
  task,
  busy,
  mode,
  returnFocus,
  editingDate,
  onOpen,
  onClose,
  onEditDue,
  onSaveDue,
  onAskWaive,
  onWaive,
  onAttach,
  onDetach,
}: {
  task: CaseTaskRow;
  busy: boolean;
  mode: 'closed' | 'menu' | 'editing' | 'confirmingWaive';
  returnFocus: boolean;
  editingDate: string;
  onOpen: () => void;
  onClose: () => void;
  onEditDue: () => void;
  onSaveDue: () => void;
  onAskWaive: () => void;
  onWaive: (waived: boolean) => void;
  onAttach: (file: File) => void;
  onDetach: () => void;
}) {
  if (mode === 'editing') {
    return (
      <div key="editing" className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-ghost"
          disabled={busy || editingDate === ''}
          onClick={onSaveDue}
        >
          保存
        </button>
        <button type="button" className="btn-ghost" onClick={onClose}>
          やめる
        </button>
      </div>
    );
  }

  if (mode === 'confirmingWaive') {
    // 誤操作を防ぐため、その行で確認してから変更する。既定のフォーカスは安全な「やめる」に置く
    return (
      <div
        key="confirmingWaive"
        role="group"
        aria-label={`${task.title}を対応不要にするかの確認`}
        className="flex flex-wrap items-center gap-2 rounded-button bg-danger-bg px-2 py-1"
      >
        <span className="text-label text-danger">対応不要にしますか？</span>
        <button
          type="button"
          className="btn-ghost border-danger bg-danger text-white hover:bg-danger hover:opacity-90"
          disabled={busy}
          onClick={() => onWaive(true)}
        >
          はい
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onClose} autoFocus>
          やめる
        </button>
      </div>
    );
  }

  if (mode === 'menu') {
    const waivable = WAIVABLE_STATUSES.includes(task.status);
    return (
      <div
        key="menu"
        role="group"
        aria-label={`${task.title}の変更`}
        className="flex flex-wrap gap-2"
      >
        <button type="button" className="btn-ghost" onClick={onEditDue} autoFocus>
          期限を変更
        </button>
        {waivable &&
          (task.status === 'waived' ? (
            <button
              type="button"
              className="btn-ghost"
              disabled={busy}
              onClick={() => onWaive(false)}
            >
              対応不要を解除
            </button>
          ) : (
            <button type="button" className="btn-ghost" disabled={busy} onClick={onAskWaive}>
              対応不要にする
            </button>
          ))}
        {/* 進行表などを新郎新婦に渡す（#875）。選んだらすぐ送る */}
        <label
          className={`btn-ghost cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`}
        >
          {task.attachment ? 'PDFを差し替える' : 'PDFを付ける'}
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              // 失敗したあと同じファイルを選び直しても送れるよう、選択を空に戻す
              e.target.value = '';
              if (file) onAttach(file);
            }}
          />
        </label>
        {task.attachment && (
          <button type="button" className="btn-ghost" disabled={busy} onClick={onDetach}>
            PDFを外す
          </button>
        )}
        <button type="button" className="btn-ghost" onClick={onClose}>
          閉じる
        </button>
      </div>
    );
  }

  return (
    <button
      key="closed"
      type="button"
      className="btn-ghost"
      aria-label={`${task.title}を変更`}
      onClick={onOpen}
      autoFocus={returnFocus}
    >
      変更
    </button>
  );
}
