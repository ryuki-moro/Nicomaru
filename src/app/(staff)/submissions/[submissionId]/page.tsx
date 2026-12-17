/**
 * D02 提出物確認画面 — 提出内容の表示と確認（3-3-4 機能4-3、4-3 D02、6-7）。
 *
 * 表示は Server Component から RLS 適用クライアントで直接 select し（6-5）、
 * ステータス確定だけを Route Handler（/api/submissions/{id}/review）に投げる。
 * 複数テーブル（task_submissions／case_tasks／communication_logs）を跨ぐ更新のため、
 * ここは 6-5 の「サーバー側APIに集約する」条件に当たる。
 *
 * AI補助（Phase 3）はこの画面に3つ乗る（7-2）。
 *   9-1 分類        … 提出時に自動投入されたジョブの結果を表示・修正（ClassificationPanel）
 *   9-3 文面下書き  … 確認フォームの中（ReviewForm → DraftAssist）
 *   9-4 不備チェック … ①ルールベースはここで毎回かけ、②LLM は画面から依頼（DefectPanel）
 * いずれも失敗しても確認作業は続けられる（7-1「他機能の利用に影響を与えない」）。
 */
import { BgmAnswerTable } from '@/components/bgm/BgmAnswerTable';
import { bgmSheetOf, parseBgmAnswer } from '@/lib/bgm-sheet';
import { linkAnswerOf, safeLinkHref } from '@/lib/link-answer';
import { choiceDetailsOf } from '@/lib/choice-details';
import { ChoiceDetailView } from '@/components/tasks/ChoiceDetailView';
import { AiAssistDetails } from '@/app/(staff)/submissions/[submissionId]/AiAssistDetails';
import { ClassificationPanel } from '@/app/(staff)/submissions/[submissionId]/ClassificationPanel';
import { DefectPanel } from '@/app/(staff)/submissions/[submissionId]/DefectPanel';
import {
  ReviewForm,
  SubmissionFileLink,
} from '@/app/(staff)/submissions/[submissionId]/ReviewForm';
import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { ReviewStatusBadge } from '@/components/ui/StatusBadge';
import { adoptedOutput, trimForAi, type AiJobStatus } from '@/lib/ai/assist';
import type { DefectFinding } from '@/lib/ai/defectCheck';
import { csvSchemaOf } from '@/lib/ai/submissionCheck';
import { requirePageUser } from '@/lib/auth/session';
import {
  STAFF_ROLES,
  SUBMISSION_FORMAT_LABEL,
  type ReviewStatus,
  type SubmissionFormat,
  type TaskStatus,
} from '@/lib/constants';
import { readPii } from '@/lib/crypto';
import { aiAssistStatus, checkStoredCsv, latestJobForTask as d1AiJob } from '@/lib/d1/ai';
import { localDB, localFiles } from '@/lib/d1/runtime';
import { coupleNames as d1CoupleNames, submissionRow } from '@/lib/d1/tasks';
import { fromPostgresError } from '@/lib/errors';
import { formatCoupleNames, formatDate, formatDateTime, todayInJst } from '@/lib/format';
import Link from 'next/link';
import { notFound } from 'next/navigation';
interface SubmissionDetail {
  id: string;
  submission_type: SubmissionFormat;
  text_value: string | null;
  selected_value: string | null;
  content_json: unknown;
  file_id: string | null;
  comment: string | null;
  review_status: ReviewStatus;
  planner_feedback: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  case_tasks: {
    id: string;
    title: string;
    description: string | null;
    due_date: string;
    status: TaskStatus;
    case_id: string;
    /** 9-4 ①の期待列（task_templates.default_options から複写される。7-2） */
    options: Record<string, unknown> | null;
    wedding_cases: {
      id: string;
      case_code: string;
      wedding_date: string;
    };
  };
  storage_files: {
    id: string;
    bucket: string;
    object_path: string;
    original_filename: string | null;
    mime_type: string | null;
    file_size_bytes: number | null;
  } | null;
}
interface CoupleProfileRow {
  partner_role: string;
  full_name: string | null;
  is_primary_contact: boolean;
}
function formatFileSize(bytes: number | null): string {
  if (bytes === null) return '';
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.max(1, Math.round(kb))} KB` : `${(kb / 1024).toFixed(1)} MB`;
}
export default async function SubmissionReviewPage({
  params,
}: {
  params: Promise<{
    submissionId: string;
  }>;
}) {
  const { submissionId } = await params;
  const user = await requirePageUser(...STAFF_ROLES);
  const { data, error } = {
    data: await submissionRow(await localDB(), user, submissionId).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'status' in error && error.status === 404)
        notFound();
      throw error;
    }),
    error: null,
  };
  // RLS で弾かれた場合も 0 行になるため、404 として扱う（存在有無を漏らさない。4-3／6-5-1）
  if (error) throw fromPostgresError(error);
  if (!data) notFound();
  const submission = data as unknown as SubmissionDetail;
  const task = submission.case_tasks;
  const weddingCase = task.wedding_cases;
  // couple_profiles は memo が列レベルで剥奪されているため COUPLE_PROFILE_COLUMNS を使う（付録A）
  const { data: profiles, error: profileError } = {
    data: await d1CoupleNames(await localDB(), user, [task.case_id]),
    error: null,
  };
  if (profileError) throw fromPostgresError(profileError);
  const coupleName = formatCoupleNames(
    ((profiles ?? []) as unknown as CoupleProfileRow[]).map((profile) => ({
      partnerRole: profile.partner_role,
      fullName: readPii(profile.full_name),
    })),
  );
  // 「対応不要」（waived）にした宿題は確認の対象外。
  // API 側も 422 で弾くが（/api/submissions/{id}/review）、押せるボタンを出したまま
  // エラーで返すのは導線として不親切なので、フォーム自体を出さない（表6-9）。
  const isWaived = task.status === 'waived';
  // 「修正をお願いする」で差し戻した提出は、確認済みと読み違えない見出しにする（#790）
  const isReturned = submission.review_status === 'needs_fix';
  const isPending =
    Boolean(
      (
        data as {
          is_latest?: number;
        }
      ).is_latest,
    ) &&
    submission.review_status === 'submitted' &&
    !isWaived;
  // 一覧（/submissions）と同じ判定: 確認待ちのあいだ、期限日の翌日から期限切れとして示す。
  const isOverdue = isPending && task.due_date < todayInJst();
  const textValue = readPii(submission.text_value);
  // BGMシート付きのやることは、読み戻せる回答だけ表で見せる（読めなければ元の文章のまま）
  const bgmSheet = bgmSheetOf(task.options);
  const bgmAnswer = bgmSheet ? parseBgmAnswer(textValue, bgmSheet) : null;
  // 共有リンクで受け取るやることは、http(s) のURLだけリンクにする（それ以外は文字のまま）
  const linkHref = linkAnswerOf(task.options) ? safeLinkHref(textValue) : null;
  // 選んだ料理コース・引出物などの中身（options.choiceDetails）を、選択肢の名前の下に添える
  const selectedDetail = submission.selected_value
    ? choiceDetailsOf(task.options, [submission.selected_value])[submission.selected_value]
    : undefined;
  // ---------------------------------------------------------------- AI補助（7-2）
  // 9-4 ①ルールベースは描画のたびにかけ直す（保存しない。submissionCheck.ts の冒頭を参照）。
  // 検査できない宿題（csvSchema 未設定・CSV以外）は null のままにして、欄ごと出さない。
  let ruleFindings: DefectFinding[] | null = null;
  let defectInput: string | null = null;
  const csvSchema = csvSchemaOf(task.options);
  if (csvSchema && submission.submission_type === 'file' && submission.storage_files) {
    const checked = await localFiles()
      .then((files) => checkStoredCsv(files, submission.storage_files!, task.options))
      .catch(() => null);
    if (checked) {
      ruleFindings = checked.findings;
      defectInput = checked.llmInput;
    }
  }
  // ワーカーの死活と、いま表示している提出内容に対する最新ジョブ（前の提出への結果は出さない）。
  // どれも取得に失敗したら null（＝出さない）に倒れるので、ここで例外にはならない。
  const d1 = await localDB();
  const d1Job = async (jobType: 'classification' | 'defect_check', text: string | null) =>
    text
      ? d1AiJob(d1, user, task.id, jobType, text).catch((error: unknown) => {
          console.warn('[ai] ジョブを取得できませんでした', jobType, error);
          return null;
        })
      : null;
  const [aiStatus, classificationJob, defectJob] = await Promise.all([
    aiAssistStatus(d1).catch(() => ({ available: false })),
    d1Job('classification', trimForAi(textValue)),
    d1Job('defect_check', defectInput),
  ]);
  // 差し戻し文の下書き（9-3）の材料。ルールの指摘と、確認待ち・採用済みのAIの指摘を行番号つきで渡す
  const aiDefects =
    defectJob?.status === 'done' || defectJob?.status === 'confirmed'
      ? (adoptedOutput('defect_check', defectJob)?.findings ?? [])
      : [];
  const defectNotes = [...(ruleFindings ?? []), ...aiDefects].map(
    (f) =>
      `${f.row === 0 ? 'ファイル全体' : `${f.row}行目`}${f.column ? `「${f.column}」` : ''}: ${f.detail}`,
  );
  // 開いているあいだに出し直されたら、前の内容のジョブを画面に残さないよう key で作り直す
  const classificationPanel = (
    <ClassificationPanel
      key={submission.submitted_at}
      initialJob={classificationJob}
      aiAvailable={aiStatus.available}
    />
  );
  const defectPanel = (
    <DefectPanel
      key={submission.submitted_at}
      submissionId={submission.id}
      ruleFindings={ruleFindings}
      initialJob={defectJob}
      aiAvailable={aiStatus.available}
    />
  );
  // AI補助の折りたたみに何を入れるか。DefectPanel は検査対象外（ruleFindings=null）で何も出さない。
  // 分類欄はAI停止中は結果があるときだけ出す（結果の無い欄は確認フォーム内の1行の案内にまとめる）。
  const showDefect = ruleFindings !== null;
  const showClassification = aiStatus.available || classificationJob !== null;
  const defectCount = (ruleFindings?.length ?? 0) + aiDefects.length;
  const aiSummary = [
    showDefect &&
      `不備チェック ${defectCount > 0 ? `${defectCount}件の指摘` : '指摘なし'}` +
        (defectJob?.status === 'queued' || defectJob?.status === 'processing'
          ? '（AI確認中）'
          : defectJob?.status === 'failed'
            ? '（AIの確認はできませんでした）'
            : ''),
    showClassification &&
      (!classificationJob
        ? '分類 未依頼'
        : // AI停止中は終わっていない分類が進まないので「作成中」と言わない（#792）
          !aiStatus.available &&
            (classificationJob.status === 'queued' || classificationJob.status === 'processing')
          ? '分類 AIが使えるようになると作成します'
          : CLASSIFICATION_STATE_LABEL[classificationJob.status]),
    !aiStatus.available && 'AIは現在使えません',
  ]
    .filter(Boolean)
    .join('／');
  // 確認してほしいもの（不備の指摘・確認待ちの分類）があるときは開いた状態で始める
  const aiInitiallyOpen =
    (showDefect && defectCount > 0) || (showClassification && classificationJob?.status === 'done');

  return (
    <div>
      <Breadcrumbs
        className="mb-3"
        items={[
          DASHBOARD_CRUMB,
          { label: '提出物確認', href: '/submissions' },
          { label: task.title },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <h1 className="page-title">{task.title}</h1>
        {/* 状態はタイトル横の1か所にまとめる。期限切れは色だけに頼らず文字で並べて示す */}
        <ReviewStatusBadge status={submission.review_status} />
        {isOverdue && <span className="badge-danger whitespace-nowrap">期限切れ</span>}
      </div>
      <p className="mt-1 text-label text-text-muted">
        <Link href={`/cases/${task.case_id}`} className="btn-ghost mr-2">
          {weddingCase.case_code}
        </Link>
        {coupleName && ` / ${coupleName} さま`}
      </p>

      <section className="card mt-4">
        <h2 className="text-body font-bold text-text-primary">提出内容</h2>

        {/* 確認の主役は回答そのもの。本文を最上部に大きく置き、提出形式・日時などは下に小さく添える */}
        <div className="mt-2">
          {submission.submission_type === 'text' &&
            (bgmAnswer && bgmSheet ? (
              <BgmAnswerTable answer={bgmAnswer} config={bgmSheet} />
            ) : linkHref ? (
              // 共有リンクで受け取るやること。別タブで開き、遷移元を相手に渡さない
              <p className="break-all text-base">
                <a
                  href={linkHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline"
                >
                  {linkHref}
                </a>
                <span className="mt-1 block text-label text-text-muted">
                  共有サービスのリンクです。期限切れになる前に保存してください。
                </span>
              </p>
            ) : (
              <p className="whitespace-pre-wrap text-base text-text-primary">
                {textValue || '（入力なし）'}
              </p>
            ))}

          {submission.submission_type === 'select' && (
            <p className="text-title font-bold text-text-primary">
              {submission.selected_value ?? '（未選択）'}
            </p>
          )}
          {submission.submission_type === 'select' && selectedDetail && (
            <div className="mt-1">
              <ChoiceDetailView detail={selectedDetail} />
            </div>
          )}

          {submission.submission_type === 'file' &&
            (submission.storage_files ? (
              <div className="text-base">
                <SubmissionFileLink
                  fileId={submission.storage_files.id}
                  fileName={submission.storage_files.original_filename ?? '添付ファイル'}
                />
              </div>
            ) : (
              <p className="text-base text-text-muted">添付ファイルは削除されています。</p>
            ))}

          {submission.submission_type === 'file' && submission.storage_files?.file_size_bytes && (
            <p className="mt-1 text-label text-text-muted">
              {formatFileSize(submission.storage_files.file_size_bytes)}
            </p>
          )}

          {/* 6-7: submission_format='none'（確認のみ）も1行の提出として扱う */}
          {submission.submission_type === 'none' && (
            <p className="text-base text-text-primary">内容を確認した旨の報告を受け取りました。</p>
          )}

          {/* CSV 等の構造化提出内容。取り込み結果をそのまま確認できるようにしておく（5-3） */}
          {submission.content_json != null && (
            <pre className="table-wrap mt-3 max-h-64 overflow-auto p-3 text-caption text-text-secondary">
              {JSON.stringify(submission.content_json, null, 2)}
            </pre>
          )}
        </div>

        <dl className="mt-3 grid gap-1 border-t border-border-light pt-3 text-caption text-text-secondary">
          <Row label="提出形式">{SUBMISSION_FORMAT_LABEL[submission.submission_type]}</Row>
          <Row label="提出日時">{formatDateTime(submission.submitted_at)}</Row>
          <Row label="やることの期限">{formatDate(task.due_date)}</Row>
        </dl>

        {submission.comment && (
          <div className="mt-3 border-t border-border-light pt-3">
            <p className="text-label text-text-muted">新郎新婦からの補足</p>
            <p className="mt-1 whitespace-pre-wrap text-body text-text-primary">
              {submission.comment}
            </p>
          </div>
        )}
      </section>

      {/*
        主作業の順序は AI の稼働状態・結果の有無にかかわらず「提出内容 → 確認結果」で固定する。
        AI補助（分類・不備チェック）は確認結果のあとの折りたたみ「AIの補助」にまとめ、
        見出しの1行で件数・状態だけを先に示す。
      */}
      {isPending ? (
        <section className="card mt-4">
          <h2 className="text-body font-bold text-text-primary">確認結果を登録する</h2>
          <p className="mb-3 mt-1 text-label text-text-muted">
            「修正をお願いする」を選んだ場合は、どこを直していただきたいかをコメントに書いてください。
          </p>
          <ReviewForm
            submissionId={submission.id}
            submittedAt={submission.submitted_at}
            caseId={task.case_id}
            taskId={task.id}
            taskTitle={task.title}
            aiAvailable={aiStatus.available}
            sourceText={textValue ?? ''}
            taskDescription={task.description ?? ''}
            defectNotes={defectNotes}
          />
        </section>
      ) : (
        <section className="card mt-4">
          <h2 className="text-body font-bold text-text-primary">
            {isWaived
              ? 'このやることは「対応不要」です'
              : isReturned
                ? '修正をお願いした内容'
                : '確認済みの内容'}
          </h2>
          <p className="mt-1 text-body text-text-secondary">
            {isWaived
              ? '案件詳細で「対応不要」に設定されているため、確認の必要はありません。' +
                '確認が必要な場合は、案件詳細で対応不要を解除してください。'
              : submission.reviewed_at
                ? `${formatDateTime(submission.reviewed_at)} に${isReturned ? '修正をお願いしました' : '確認結果を登録しました'}。`
                : 'この提出はすでに確認が終わっています。'}
          </p>
          {submission.planner_feedback && (
            <p className="mt-2 whitespace-pre-wrap text-body text-text-primary">
              {submission.planner_feedback}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/submissions" className="btn-ghost">
              提出物確認へ戻る
            </Link>
            <Link href={`/cases/${task.case_id}`} className="btn-ghost">
              案件詳細を見る
            </Link>
          </div>
        </section>
      )}

      {(showDefect || showClassification) && (
        <section aria-labelledby="ai-assist-heading" className="card mt-4">
          {/* 見出しと要約は折りたたみ（summary）の外に置き、見出しとして辿れるようにする */}
          <h2 id="ai-assist-heading" className="text-body font-bold text-text-primary">
            AIの補助
          </h2>
          <p className="mt-1 text-label text-text-muted">{aiSummary}</p>
          <AiAssistDetails initiallyOpen={aiInitiallyOpen}>
            {showDefect && <div className="pb-4">{defectPanel}</div>}
            {showClassification && <div className="py-4 first:pt-0">{classificationPanel}</div>}
          </AiAssistDetails>
        </section>
      )}
    </div>
  );
}
/** 分類ジョブの状態を、折りたたみの見出しに添える短い言葉にする。 */
const CLASSIFICATION_STATE_LABEL: Record<AiJobStatus, string> = {
  queued: '分類 作成中',
  processing: '分類 作成中',
  done: '分類 確認待ち',
  confirmed: '分類 採用済み',
  discarded: '分類 破棄済み',
  failed: '分類 作成できませんでした',
};
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-28 shrink-0 text-caption text-text-muted">{label}</dt>
      <dd className="text-text-primary">{children}</dd>
    </div>
  );
}
