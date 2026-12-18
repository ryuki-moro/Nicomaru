/**
 * M03 宿題詳細・提出（couple）。
 *
 * 正本: 基本設計書 Version 1.2 3-3-3「宿題詳細・提出」および 4-3「M03」表4-13。
 *   - 説明・提出フォーマット・選択肢・期限を表示する。値はすべて case_tasks に
 *     スナップショットされているため、task_templates は参照しない（6-6-2）。
 *   - 表示する入力項目は case_tasks.submission_format に従う（text／select／file／none）。
 *
 * /api/tasks/{taskId}/submit に寄せる。どの宿題が見えるかは付録A の RLS が決める。
 */
import { ConfirmedAnswer } from '@/app/(couple)/mypage/tasks/[taskId]/ConfirmedAnswer';
import { TranslatableText } from '@/app/(couple)/mypage/tasks/[taskId]/TranslatableText';
import { SubmitForm } from '@/app/(couple)/mypage/tasks/[taskId]/SubmitForm';
import { taskBackHref, type TaskBackQuery } from '@/app/(couple)/mypage/tasks/taskLinks';
import { BgmAnswerTable } from '@/components/bgm/BgmAnswerTable';
import { ChoiceDetailView } from '@/components/tasks/ChoiceDetailView';
import { FileOpenButton } from '@/components/tasks/FileOpenButton';
import { ListAnswerTable } from '@/components/tasks/ListAnswerTable';
import { TaskStatusBadge } from '@/components/ui/StatusBadge';
import { requirePageUser } from '@/lib/auth/session';
import { bgmSheetOf, parseBgmAnswer } from '@/lib/bgm-sheet';
import { choiceDetailsOf } from '@/lib/choice-details';
import { linkAnswerOf } from '@/lib/link-answer';
import { listSheetOf, parseListAnswer } from '@/lib/list-sheet';
import {
  ALLOWED_FILE_TYPES,
  type AllowedFileType,
  type ReviewStatus,
  type SubmissionFormat,
  type TaskStatus,
} from '@/lib/constants';
import { isEncrypted, readPii } from '@/lib/crypto';
import { confirmedTranslations } from '@/lib/d1/ai';
import { localDB } from '@/lib/d1/runtime';
import { lastReviewedSubmission, latestSubmission, taskRow } from '@/lib/d1/tasks';
import { formatDateJp, formatDateTime } from '@/lib/format';
import { type IsoDate } from '@/lib/services/schedule';
import {
  isConfirmOnlyDone,
  isResubmission,
  submitButtonLabel,
  TASK_ANSWER_METHOD_LABEL,
} from '@/lib/task-display';
import Link from '@/components/Link';
import { notFound } from 'next/navigation';
export const metadata = { title: 'やることの詳細' };
interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  submission_format: SubmissionFormat;
  allowed_file_types: unknown;
  options: Record<string, unknown> | null;
  due_date: IsoDate;
  status: TaskStatus;
  /** プランナーが付けたPDF（#875） */
  attachment_file_id: string | null;
}
interface SubmissionRow {
  id: string;
  text_value: string | null;
  selected_value: string | null;
  file_id: string | null;
  comment: string | null;
  review_status: ReviewStatus;
  planner_feedback: string | null;
  submitted_by: string;
  submitted_at: string;
}
/**
 * task_submissions.text_value はアプリ側 AES-256-GCM の暗号化対象（5-3／13-1）。
 * 開発用シードなど平文のまま入っている値も表示できるよう readPii を使う。
 *
 * ただしここは「提出フォームの初期値」なので、読めなかった値をそのまま入れると
 * 暗号文が本文として提出され直す。readPii は復号できない値を素通しするため、
 * 暗号化形式のまま残っているものだけ空欄にする。
 */
function initialText(stored: string | null): string {
  const value = readPii(stored);
  return isEncrypted(value) ? '' : value;
}
function choicesOf(options: Record<string, unknown> | null): string[] {
  const raw = options?.choices;
  return Array.isArray(raw) ? raw.filter((c): c is string => typeof c === 'string') : [];
}
function allowedTypesOf(raw: unknown): AllowedFileType[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (v): v is AllowedFileType =>
      typeof v === 'string' && (ALLOWED_FILE_TYPES as readonly string[]).includes(v),
  );
}
export default async function TaskDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{
    taskId: string;
  }>;
  // from: ホーム・タイムラインから来たとき。tab/page: 宿題一覧から来たときの表示（#301）
  searchParams: Promise<TaskBackQuery>;
}) {
  const { taskId } = await params;
  const backHref = taskBackHref(await searchParams);
  const user = await requirePageUser('couple');
  const taskResult = {
    data: await taskRow(await localDB(), user, taskId).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'status' in error && error.status === 404)
        notFound();
      throw error;
    }),
    error: null,
  };
  // 不存在・権限外はいずれも 404 として扱う（4-3 エラー表示規約）。
  // RLS で弾かれた場合も 0 行として返るため、存在の有無を推測させない。
  if (taskResult.error || !taskResult.data) notFound();
  const task = taskResult.data as TaskRow;
  // 最新提出。draft は本人にしか見えない（付録A task_submissions_hide_draft）。
  const submissionResult = { data: await latestSubmission(await localDB(), user, taskId) };
  const latest = (submissionResult.data ?? null) as SubmissionRow | null;
  // 差し戻し・確認済みのあとに一時保存すると、最新は未提出の下書きになる。
  // プランナーのコメントと確認済みの回答は、下書きではなく確認された提出から出す（#744）
  const reviewed =
    latest?.review_status === 'draft'
      ? ((await lastReviewedSubmission(await localDB(), user, taskId)) as SubmissionRow | null)
      : latest;
  const fileNameOf = async (fileId: string | null | undefined) =>
    fileId
      ? ((
          await (
            await localDB()
          )
            .prepare('SELECT original_filename FROM storage_files WHERE id=? AND case_id=?')
            .bind(fileId, taskResult.data.case_id)
            .first<{ original_filename: string | null }>()
        )?.original_filename ?? null)
      : null;
  const attachedFileName = await fileNameOf(latest?.file_id);
  const plannerPdfName = await fileNameOf(task.attachment_file_id);
  const reviewedFileName =
    reviewed === latest ? attachedFileName : await fileNameOf(reviewed?.file_id);
  // 9-11 翻訳補助: プランナーが確認済みにした英訳だけを、原文と切り替えて見せる（正は原文）
  const feedback =
    task.status === 'needs_fix' || task.status === 'confirmed' ? reviewed?.planner_feedback : null;
  const translations = await confirmedTranslations(
    await localDB(),
    (task as unknown as { case_id: string }).case_id,
    task.id,
    [task.description, feedback].map((text) => text?.trim() ?? '').filter(Boolean),
  );
  const format = task.submission_format;
  const defaultText = initialText(latest?.text_value ?? null);
  const defaultComment = latest?.comment ?? '';
  // 確認済の宿題で読み取り表示する回答。空の項目は出さない。
  const confirmOnlyDone = isConfirmOnlyDone(format, task.status, latest?.review_status);
  const choices = choicesOf(task.options);
  const choiceDetails = format === 'select' ? choiceDetailsOf(task.options, choices) : {};
  const selectedDetail = reviewed?.selected_value
    ? choiceDetails[reviewed.selected_value]
    : undefined;
  const reviewedText = initialText(reviewed?.text_value ?? null);
  const bgmSheet = format === 'text' ? bgmSheetOf(task.options) : null;
  const bgmAnswer = bgmSheet ? parseBgmAnswer(reviewedText, bgmSheet) : null;
  const listSheet = format === 'text' && !bgmSheet ? listSheetOf(task.options) : null;
  const listAnswer = listSheet ? parseListAnswer(reviewedText, listSheet) : null;
  const answerContent =
    format === 'text' && bgmSheet && bgmAnswer ? (
      <BgmAnswerTable answer={bgmAnswer} config={bgmSheet} />
    ) : format === 'text' && listSheet && listAnswer ? (
      <ListAnswerTable rows={listAnswer} config={listSheet} />
    ) : undefined;
  const answerItems = [
    {
      label: '回答',
      value: format === 'text' ? reviewedText : (reviewed?.selected_value ?? ''),
      content: answerContent,
      // 選んだコース・引出物の中身も、確認済みの画面で見返せるようにする
      detail: selectedDetail ? (
        <div className="mt-1 whitespace-normal">
          <ChoiceDetailView detail={selectedDetail} />
        </div>
      ) : undefined,
    },
    { label: '添付画像', value: reviewedFileName ?? '' },
    { label: format === 'none' ? 'ひとこと' : '補足', value: reviewed?.comment ?? '' },
  ].filter((item) => item.value !== '');
  const form = (
    <SubmitForm
      taskId={task.id}
      submissionFormat={format}
      choices={choices}
      choiceDetails={choiceDetails}
      bgmSheet={bgmSheet}
      listSheet={listSheet}
      linkAnswer={format === 'text' ? linkAnswerOf(task.options) : null}
      allowedFileTypes={allowedTypesOf(task.allowed_file_types)}
      defaultText={defaultText}
      defaultSelected={latest?.selected_value ?? ''}
      defaultComment={defaultComment}
      defaultFileId={latest?.file_id ?? null}
      defaultFileName={attachedFileName}
      // submission_format='none' は「確認しました」、提出済みからは「再提出する」（表4-13・#300）
      submitLabel={submitButtonLabel(format, latest?.review_status)}
      resubmission={isResubmission(latest?.review_status)}
      canSaveDraft={latest?.review_status !== 'submitted'}
      baseSubmittedAt={latest?.submitted_at ?? null}
      baseReviewStatus={latest?.review_status ?? null}
      backHref={backHref}
    />
  );
  const draftNotice = latest?.review_status === 'draft' && (
    <div className="banner-info">
      <span>
        {latest.submitted_by === user.id
          ? '保存した内容を読み込みました。続きから入力できます。'
          : 'パートナーが一時保存した内容を読み込みました。続きから入力して、保存や提出ができます。'}
      </span>
    </div>
  );
  return (
    // data-wide-form: 入力する画面なので、PC幅では本文を 560px に広げる（(couple)/layout.tsx）
    <div data-wide-form className="flex flex-col gap-3">
      <header>
        <h1 className="page-title">{task.title}</h1>
        <div className="mt-2 flex items-center gap-2">
          <TaskStatusBadge status={task.status} audience="couple" />
          <span className="text-body text-text-muted">
            {formatDateJp(task.due_date)}まで・{TASK_ANSWER_METHOD_LABEL[format]}
          </span>
        </div>
      </header>

      {task.description && (
        <TranslatableText
          original={task.description}
          translation={translations.get(task.description.trim()) ?? null}
          className="card whitespace-pre-wrap text-body text-text-secondary"
        />
      )}

      {task.attachment_file_id && plannerPdfName && (
        <FileOpenButton fileId={task.attachment_file_id} fileName={plannerPdfName} />
      )}

      {/* 不備あり・確認済み時のプランナーコメント。責める調子にならないよう情報バナーで示す（4-3 M01 の方針）。
          確認済みでも任意コメントを書けるため、届かないまま消えないよう同じ形で見せる */}
      {feedback && (
        <div className="banner-info">
          <span>
            <span className="block font-bold">プランナーからのご連絡</span>
            <TranslatableText
              original={feedback}
              translation={translations.get(feedback.trim()) ?? null}
              className="block whitespace-pre-wrap"
            />
          </span>
        </div>
      )}

      {task.status !== 'confirmed' && draftNotice}

      {confirmOnlyDone && (
        <div className="banner-info">
          <span>確認済み（{formatDateTime(latest?.submitted_at)}）</span>
        </div>
      )}

      {task.status === 'confirmed' && !confirmOnlyDone && (
        <div className="banner-info">
          <span>
            {format === 'none'
              ? '確認済みです。'
              : latest?.review_status === 'draft'
                ? '確認済みです。一時保存した変更は、まだ提出していません。続きは「内容を変更する」から入力できます。'
                : '確認済みです。内容を変えたいときは「内容を変更する」を押してください。'}
          </span>
        </div>
      )}

      {task.status === 'waived' ? (
        // waived（マイページ表示は「対応不要」）は提出の対象外（表6-9）
        <>
          <p className="card text-body text-text-secondary">
            このやることは対応不要になりました。提出は必要ありません。
          </p>
          <Link href={backHref} className="btn-ghost self-center">
            戻る
          </Link>
        </>
      ) : task.status === 'confirmed' || confirmOnlyDone ? (
        <ConfirmedAnswer items={answerItems} backHref={backHref} canChange={format !== 'none'}>
          {draftNotice}
          {form}
        </ConfirmedAnswer>
      ) : (
        form
      )}
    </div>
  );
}
