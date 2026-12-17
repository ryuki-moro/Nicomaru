/**
 * D02 の対話部分（表4-15）。Server Component から切り出したクライアント側。
 *
 *   確認ステータス: ラジオ（確認済／不備あり）必須
 *   コメント      : 不備あり時必須・1000字上限
 *
 * AI補助のうち 9-3（コメント下書き）はこのフォームの中、コメント欄の直下に置く（DraftAssist）。
 * 読み元・書き先であるコメント欄のすぐそばに置き、往復スクロールを無くすため。
 * 下書きは「コメント欄に入れる」までで、送信も確定もしない（7-1）。
 * 9-4（不備一次チェック）は確認結果の入力とは独立した参考情報なので、別セクションに置く。
 * 添付ファイルの署名付きURL取得も同じ画面の対話操作なので本ファイルにまとめている。
 */
'use client';
import { DraftAssist } from '@/app/(staff)/submissions/[submissionId]/DraftAssist';
import { TranslationPanel } from '@/app/(staff)/submissions/[submissionId]/TranslationPanel';
import { AiUnavailable } from '@/components/ai/AiNotice';
import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import { ApiCallError, api, handleApiError } from '@/lib/api/client';
import { INPUT_LIMITS, REVIEW_DECISIONS, type ReviewDecision } from '@/lib/constants';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { flushSync } from 'react-dom';

const REVIEW_DECISION_FIRST_ID = `review-decision-${REVIEW_DECISIONS[0]}`;
const REVIEW_COMMENT_ID = 'review-comment';
/** 選ぶ操作の名前。席次・演出の確認ボタン（修正をお願いする）とそろえる。一覧の状態ラベルは変えない */
const REVIEW_CHOICE_LABEL: Record<ReviewDecision, string> = {
  confirmed: '確認済み',
  needs_fix: '修正をお願いする',
};

/** 検証エラー後に該当欄へフォーカスを移す。flushSync で aria-invalid／aria-describedby を反映してから呼ぶ。 */
function focusElement(id: string) {
  if (typeof document === 'undefined') return;
  document.getElementById(id)?.focus();
}
interface Props {
  submissionId: string;
  /** 表示している提出の submitted_at。出し直されていたら確定時に 409 にする */
  submittedAt: string;
  /** 9-3 の下書き依頼に使う */
  caseId: string;
  /** 9-3 の下書き依頼に使う（ジョブを宿題に紐づける） */
  taskId: string;
  taskTitle: string;
  aiAvailable: boolean;
  /** 9-11 翻訳の初期値（提出の自由記述）。無い画面では空 */
  sourceText?: string;
  /** 9-11 新郎新婦の画面で訳と切り替えて見せる、宿題の説明 */
  taskDescription?: string;
  /** 一次チェックの指摘（行番号つき）。差し戻し文の下書きの材料にする */
  defectNotes?: string[];
}
export function ReviewForm({
  submissionId,
  submittedAt,
  caseId,
  taskId,
  taskTitle,
  aiAvailable,
  sourceText = '',
  taskDescription = '',
  defectNotes = [],
}: Props) {
  const router = useRouter();
  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [comment, setComment] = useState('');
  const [pending, setPending] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // AIの結果が出て画面が描き直されても、開いたときに見ていた提出を基準にする
  const [baseSubmittedAt] = useState(submittedAt);
  function clearFieldErrors(...keys: string[]) {
    if (!keys.some((key) => fieldErrors[key])) return;
    setFieldErrors((current) => {
      const next = { ...current };
      for (const key of keys) delete next[key];
      return next;
    });
  }
  function updateComment(next: string) {
    setComment(next);
    clearFieldErrors('comment');
  }
  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSummaryError(null);
    setFieldErrors({});
    // 送信前の入力チェック（4-3 エラー表示規約。サーバー側でも同じ規則を再検証する）
    if (!decision) {
      flushSync(() => setFieldErrors({ decision: '確認結果を選択してください' }));
      focusElement(REVIEW_DECISION_FIRST_ID);
      return;
    }
    if (decision === 'needs_fix' && comment.trim() === '') {
      flushSync(() => setFieldErrors({ comment: '不備の内容を入力してください' }));
      focusElement(REVIEW_COMMENT_ID);
      return;
    }
    setPending(true);
    try {
      await api.post(`/api/submissions/${submissionId}/review`, {
        baseSubmittedAt,
        decision,
        comment: comment.trim() === '' ? null : comment.trim(),
      });
      // 確定後は提出物確認の一覧へ戻し、一覧の上で結果を知らせる（?reviewed= は ID だけを渡す）。
      // 4-3 D02 は「K02 案件詳細へ」だが、この画面へはグローバルナビの一覧から入るので、
      // 1件ごとに案件詳細へ飛ばすと一覧へ戻り直す手間になる（docs/ui-review/p2 中-4）。
      router.push(`/submissions?reviewed=${submissionId}`);
      router.refresh();
    } catch (error) {
      // 4-3 エラー表示規約: 権限エラー・不存在は P04 へ遷移する。
      // 他のプランナーが先に確認を確定させた場合などがここに来る。
      let nextFieldErrors: Record<string, string> = {};
      let navigated = false;
      flushSync(() => {
        navigated = handleApiError(error, router, {
          onSummary: setSummaryError,
          onFieldErrors: (errors) => {
            nextFieldErrors = errors;
            setFieldErrors(errors);
          },
        });
      });
      if (!navigated) {
        if (nextFieldErrors.decision) focusElement(REVIEW_DECISION_FIRST_ID);
        else if (nextFieldErrors.comment) focusElement(REVIEW_COMMENT_ID);
      }
      setPending(false);
    }
  }
  return (
    <form method="post" onSubmit={handleSubmit} noValidate>
      <ErrorSummary message={summaryError} />

      <fieldset
        className="mb-4"
        role="radiogroup"
        aria-labelledby="review-decision-legend"
        aria-invalid={fieldErrors.decision ? true : undefined}
        aria-describedby={fieldErrors.decision ? 'review-decision-error' : undefined}
      >
        <legend id="review-decision-legend" className="field-label">
          確認結果
        </legend>
        <div className="flex flex-wrap gap-4">
          {REVIEW_DECISIONS.map((value) => (
            <label
              key={value}
              className="flex min-h-[44px] cursor-pointer items-center gap-2 text-body text-text-primary"
            >
              <input
                type="radio"
                id={`review-decision-${value}`}
                name="decision"
                value={value}
                checked={decision === value}
                onChange={() => {
                  setDecision(value);
                  clearFieldErrors(
                    ...(value === 'confirmed' ? ['decision', 'comment'] : ['decision']),
                  );
                }}
                className="accent-primary"
              />
              {REVIEW_CHOICE_LABEL[value]}
            </label>
          ))}
        </div>
        <FieldError id="review-decision-error" message={fieldErrors.decision} />
      </fieldset>

      {/* 9-11 翻訳補助（拡張）。配置はコメント欄の直上。AIが使えないときは下の1行の案内にまとめる */}
      {aiAvailable && (
        <TranslationPanel
          caseId={caseId}
          taskId={taskId}
          sourceText={sourceText || comment}
          taskDescription={taskDescription}
          comment={comment}
          aiAvailable={aiAvailable}
          onAdopt={updateComment}
        />
      )}

      <div className="mb-4">
        <label htmlFor={REVIEW_COMMENT_ID} className="field-label">
          コメント{decision === 'needs_fix' ? '（必須）' : '（任意）'}
        </label>
        <textarea
          id={REVIEW_COMMENT_ID}
          name="comment"
          rows={5}
          maxLength={INPUT_LIMITS.textArea}
          value={comment}
          onChange={(event) => updateComment(event.target.value)}
          className="field"
          placeholder="直していただきたい点や、お礼のひとことをご記入ください"
          aria-invalid={fieldErrors.comment ? true : undefined}
          aria-describedby={fieldErrors.comment ? 'review-comment-error' : undefined}
        />
        <p className="mt-1 text-label text-text-muted">
          {comment.length} / {INPUT_LIMITS.textArea}字
        </p>
        <FieldError id="review-comment-error" message={fieldErrors.comment} />
      </div>

      {aiAvailable ? (
        <DraftAssist
          caseId={caseId}
          taskId={taskId}
          taskTitle={taskTitle}
          decision={decision}
          memo={comment}
          defectNotes={defectNotes}
          aiAvailable={aiAvailable}
          onAdopt={updateComment}
        />
      ) : (
        // AIが使えないあいだは、分類・翻訳・下書きの3つの欄を並べず1行の案内にまとめ、
        // 確認結果の入力を画面の下へ押し出さない（7-1 手動運用へのフォールバック）。
        // AIが無くても使える辞書翻訳だけは、折りたたみの中に残す。
        <div className="mb-4">
          <AiUnavailable
            summary="ただいまAI補助（分類・翻訳・下書き）を利用できません（詳細）"
            fallback="確認結果とコメントは、そのまま手入力で登録できます。定型表現の翻訳だけは、下の「辞書で翻訳する」でその場で訳せます。"
          >
            <TranslationPanel
              caseId={caseId}
              taskId={taskId}
              sourceText={sourceText || comment}
              aiAvailable={false}
              onAdopt={updateComment}
              hideUnavailableNotice
            />
          </AiUnavailable>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <button type="submit" className="btn-primary sm:w-40" disabled={pending}>
          {pending ? '送信中…' : '確定する'}
        </button>
        <button
          type="button"
          className="btn-secondary sm:w-40"
          disabled={pending}
          onClick={() => router.push('/submissions')}
        >
          キャンセル
        </button>
      </div>
    </form>
  );
}
/**
 * 提出ファイルのダウンロード（6-5 表6-6 /api/files/{fileId}/download）。
 * 署名付きURLは TTL 60秒・都度発行のため、ページに URL を焼き込まずクリック時に取得する。
 */
export function SubmissionFileLink({ fileId, fileName }: { fileId: string; fileName: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function handleClick() {
    setError(null);
    setPending(true);
    try {
      const { url } = await api.get<{
        url: string;
      }>(`/api/files/${fileId}/download`);
      // await のあとの window.open はポップアップブロックに掛かることがあるため、
      // アンカーの programmatic click で開く。
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (cause) {
      setError(
        cause instanceof ApiCallError
          ? cause.message
          : 'ファイルを取得できませんでした。時間をおいてお試しください',
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div>
      <button type="button" className="btn-ghost" onClick={handleClick} disabled={pending}>
        {pending ? '準備中…' : `${fileName} を開く`}
      </button>
      <FieldError message={error ?? undefined} />
    </div>
  );
}
