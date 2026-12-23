/**
 * M03 宿題詳細・提出のフォーム部分。
 *
 * 正本: 基本設計書 Version 1.2 4-3「M03 宿題詳細・提出」表4-13 および 3-3-3。
 *   - 表示する項目は case_tasks.submission_format に従う（text／select／file／none）。
 *   - ボタンは「提出する」「一時保存」「戻る」。submission_format='none' の宿題は
 *     入力欄を出さず、ラベルを「確認しました」とした1ボタンのみにする。
 *   - 入力検証エラーは項目直下、APIエラーはフォーム上部にサマリ表示する（4-3 エラー表示規約）。
 *   - 項目のエラーは aria-describedby／aria-invalid で入力欄に結び付け、送信に失敗したら
 *     上部の要約へフォーカスを移して原因と該当欄への移動手段を示す（#367）。
 *
 * ここでの検証は体感速度のための一次チェックにすぎず、
 * 受理可否の判断はすべてサーバー側（/api/tasks/{taskId}/submit・/api/files/upload）が行う。
 */
'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import Link from '@/components/Link';
import { useRouter } from 'next/navigation';

import { BgmSheetField } from '@/app/(couple)/mypage/tasks/[taskId]/BgmSheetField';
import { ListSheetField } from '@/app/(couple)/mypage/tasks/[taskId]/ListSheetField';
import { submittedListHref } from '@/app/(couple)/mypage/tasks/taskLinks';
import { ChoiceDetailView } from '@/components/tasks/ChoiceDetailView';
import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import { Modal } from '@/components/ui/Modal';
import { api, ApiCallError, handleApiError, type ApiErrorBody } from '@/lib/api/client';
import {
  bgmAnswerProblem,
  emptyBgmAnswer,
  formatBgmAnswer,
  parseBgmAnswer,
  type BgmAnswer,
  type BgmSheetConfig,
} from '@/lib/bgm-sheet';
import type { ChoiceDetail } from '@/lib/choice-details';
import {
  emptyListAnswer,
  formatListAnswer,
  listAnswerProblem,
  parseListAnswer,
  type ListSheetConfig,
  type ListSheetRow,
} from '@/lib/list-sheet';
import { useHydrated } from '@/lib/use-hydrated';
import {
  LINK_ANSWER_MAX_LENGTH,
  linkAnswerProblem,
  type LinkAnswerConfig,
} from '@/lib/link-answer';
import {
  FILE_TYPE_MIME,
  INPUT_LIMITS,
  type AllowedFileType,
  type ReviewStatus,
  type SubmissionFormat,
} from '@/lib/constants';

interface Props {
  taskId: string;
  submissionFormat: SubmissionFormat;
  /** case_tasks.options.choices（select のみ） */
  choices: string[];
  /** case_tasks.options.choiceDetails（select のみ）。選択肢ごとの内容とカタログなどのリンク */
  choiceDetails?: Record<string, ChoiceDetail>;
  /** case_tasks.options.bgmSheet（text のみ）。あればシーンごとの割り振り表で入力する */
  bgmSheet?: BgmSheetConfig | null;
  /** case_tasks.options.listSheet（text のみ）。あればアプリ内のリスト入力フォームで入力する */
  listSheet?: ListSheetConfig | null;
  /** case_tasks.options.linkAnswer（text のみ）。あれば共有リンクを1行で受け取る */
  linkAnswer?: LinkAnswerConfig | null;
  /** case_tasks.allowed_file_types（file のみ） */
  allowedFileTypes: AllowedFileType[];
  defaultText: string;
  defaultSelected: string;
  defaultComment: string;
  /** 既存提出の添付。差し替えなければそのまま引き継ぐ */
  defaultFileId: string | null;
  defaultFileName: string | null;
  /** 主ボタンのラベル。none は「確認しました」、提出済みからは「再提出する」 */
  submitLabel: string;
  /** 一時保存以外の提出が既にあるか。添付の表示を「提出済み」と「差し替え候補」に分ける */
  resubmission: boolean;
  /**
   * 一時保存を出すか。提出済み（review_status='submitted'）の内容を draft へ戻すと
   * case_tasks.status と食い違うため、その場合は出さない（サーバー側も 422 で拒否する）。
   */
  canSaveDraft: boolean;
  /** 開いたときの最新提出の submitted_at。パートナーが先に保存・提出していたら 409 にする */
  baseSubmittedAt: string | null;
  /** 開いたときの最新提出の review_status。プランナーの確認が済んでいたら 409 にする */
  baseReviewStatus: ReviewStatus | null;
  /** 「戻る」の行き先。M03 へ入ってきた画面（taskBackHref） */
  backHref: string;
}

/** 送信失敗時にフォーカスを移す、フォーム上部の要約の id。 */
export const ERROR_SUMMARY_ID = 'submit-form-errors';

/**
 * 項目エラーのキー（サーバーの details[].field と同じ名前）→ 入力欄・エラー文の id と、
 * 要約で示す項目名。file と fileId はどちらも添付欄のエラーとして扱う。
 */
const FIELD_TARGETS: Record<string, { inputId: string; errorId: string; label: string }> = {
  textValue: { inputId: 'answer-text', errorId: 'answer-text-error', label: '回答' },
  // 選択肢の移動先は描画時に「選択中の選択肢（無ければ先頭）」へ差し替える
  selectedValue: { inputId: 'answer-choice-0', errorId: 'answer-choice-error', label: '回答' },
  file: { inputId: 'answer-file', errorId: 'answer-file-error', label: '添付ファイル' },
  fileId: { inputId: 'answer-file', errorId: 'answer-file-error', label: '添付ファイル' },
  comment: { inputId: 'answer-comment', errorId: 'answer-comment-error', label: '補足' },
};

/** 要約へフォーカスを移す。flushSync で要約を描画し終えてから呼ぶ。 */
function focusErrorSummary() {
  if (typeof document === 'undefined') return;
  document.getElementById(ERROR_SUMMARY_ID)?.focus();
}

/** 拡張子の正規化。サーバー側 /api/files/upload と同じ規則にそろえる。 */
function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return '';
  const ext = filename.slice(dot + 1).toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
}

/** 選んだファイルの大きさを KB／MB で示す（5MB の上限と比べやすい単位にする）。 */
function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function validateFile(file: File, allowed: AllowedFileType[]): string | null {
  if (file.size > INPUT_LIMITS.fileBytes) return 'ファイルは1件5MBまでにしてください';
  if (!allowed.includes(extensionOf(file.name) as AllowedFileType)) {
    return `${allowed.join('・')} のファイルを選んでください`;
  }
  return null;
}

/**
 * 提出ファイルの送信。multipart のため api.post（JSON専用）ではなく fetch を直接使うが、
 * エラーは 6-5-1 の形式で受け取り ApiCallError に揃える。
 */
async function uploadFile(taskId: string, file: File): Promise<string> {
  const form = new FormData();
  form.append('taskId', taskId);
  form.append('file', file);

  const response = await fetch('/api/files/upload', { method: 'POST', body: form });
  const text = await response.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }

  if (!response.ok) {
    const body = (json as { error?: ApiErrorBody }).error ?? {
      code: 'INTERNAL_ERROR' as const,
      message: 'ファイルを送信できませんでした。時間をおいてお試しください',
      details: [],
    };
    throw new ApiCallError(body, response.status);
  }
  return (json as { fileId: string }).fileId;
}

export function SubmitForm({
  taskId,
  submissionFormat,
  choices,
  choiceDetails = {},
  bgmSheet = null,
  listSheet = null,
  linkAnswer = null,
  allowedFileTypes,
  defaultText,
  defaultSelected,
  defaultComment,
  defaultFileId,
  defaultFileName,
  submitLabel,
  resubmission,
  canSaveDraft,
  baseSubmittedAt,
  baseReviewStatus,
  backHref,
}: Props) {
  const router = useRouter();
  // 読み込みが終わる前はボタンを押しても何も起きないので、それまでは押せなくする
  const hydrated = useHydrated();
  const [text, setText] = useState(defaultText);
  const [selected, setSelected] = useState(defaultSelected);
  const [comment, setComment] = useState(defaultComment);
  const [file, setFile] = useState<File | null>(null);
  const [fileId, setFileId] = useState<string | null>(defaultFileId);
  const [savedFileName, setSavedFileName] = useState(defaultFileName);
  const [pendingFileName, setPendingFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // BGMシート・リスト入力シートの回答。保存済みの文字を読み戻せなければ空の表から始め、元の文章は参考として見せる
  const sheet = submissionFormat === 'text' ? bgmSheet : null;
  const parsedDefault = sheet ? parseBgmAnswer(defaultText, sheet) : null;
  const [bgmAnswer, setBgmAnswer] = useState<BgmAnswer | null>(
    sheet ? (parsedDefault ?? emptyBgmAnswer(sheet)) : null,
  );
  const listConfig = submissionFormat === 'text' && !sheet ? listSheet : null;
  const parsedListDefault = listConfig ? parseListAnswer(defaultText, listConfig) : null;
  const [listAnswer, setListAnswer] = useState<ListSheetRow[] | null>(
    listConfig ? (parsedListDefault ?? emptyListAnswer(listConfig)) : null,
  );
  const legacyText =
    ((sheet && !parsedDefault) || (listConfig && !parsedListDefault)) && defaultText.trim()
      ? defaultText
      : null;
  // 今の回答の文字。シート入力は表から組み立てる（未保存の判定と送信の両方でこれを使う）
  const answerText =
    sheet && bgmAnswer
      ? formatBgmAnswer(bgmAnswer, sheet)
      : listConfig && listAnswer
        ? formatListAnswer(listAnswer, listConfig)
        : text;
  // 最後に保存された（または画面を開いたときの）回答。今の入力と比べて未保存の変更を判定する（#407）
  const [baseline, setBaseline] = useState({
    // シート入力は開いたときの表を文字にしたもの（書式の違いだけで未保存と出さない）
    text:
      sheet && bgmAnswer
        ? formatBgmAnswer(bgmAnswer, sheet)
        : listConfig && listAnswer
          ? formatListAnswer(listAnswer, listConfig)
          : defaultText,
    selected: defaultSelected,
    comment: defaultComment,
  });
  // 未保存のまま「戻る」を押したときの確認
  const [confirmingBack, setConfirmingBack] = useState(false);
  const [baseAt, setBaseAt] = useState(baseSubmittedAt);
  const [baseStatus, setBaseStatus] = useState(baseReviewStatus);
  const backLinkRef = useRef<HTMLAnchorElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);

  // 入力し直した回答・補足。「未保存の変更があります」の案内に使う。
  // ファイルは選んだだけでは案内を出さない（選んだ名前が欄に出ているため）。「戻る」の確認では未保存に数える
  // 確認のみの宿題のひとこと欄は一時保存できないので、未保存の変更としては扱わない。
  const edited =
    submissionFormat !== 'none' &&
    ((submissionFormat === 'text' && answerText !== baseline.text) ||
      (submissionFormat === 'select' && selected !== baseline.selected) ||
      comment !== baseline.comment);

  // ファイルは選んだだけ（file）か、送ったが提出・一時保存が済んでいない（pendingFileName）ものを未保存とみなす。
  const dirty =
    submissionFormat !== 'none' &&
    (edited || (submissionFormat === 'file' && (file !== null || pendingFileName !== null)));

  function goBack() {
    router.push(backHref);
    router.refresh();
  }

  /** 送信する。成功したら true（提出は一覧へ移る）。失敗はフォーム上部に出して false を返す。 */
  async function send(draft: boolean): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    setFieldErrors({});

    try {
      if (submissionFormat === 'text' && !sheet && !listConfig && linkAnswer && !draft) {
        const problem = linkAnswerProblem(text);
        if (problem) {
          flushSync(() => {
            setError('共有リンクを確認してください。');
            setFieldErrors({ textValue: problem });
          });
          focusErrorSummary();
          return false;
        }
      }
      if (sheet && bgmAnswer && !draft) {
        const problem = bgmAnswerProblem(bgmAnswer, sheet);
        if (problem) {
          flushSync(() => {
            setError('BGMの内容を確認してください。');
            setFieldErrors({ textValue: problem });
          });
          focusErrorSummary();
          return false;
        }
      }
      if (listConfig && listAnswer && !draft) {
        const problem = listAnswerProblem(listAnswer, listConfig);
        if (problem) {
          flushSync(() => {
            setError('入力内容を確認してください。');
            setFieldErrors({ textValue: problem });
          });
          focusErrorSummary();
          return false;
        }
      }
      let attachedId = fileId;
      let attachedName = pendingFileName ?? savedFileName;
      if (submissionFormat === 'file' && file) {
        const localError = validateFile(file, allowedFileTypes);
        if (localError) {
          // ローカルの検証でもサーバーのエラーと同じく、要約に出してフォーカスを移す。
          flushSync(() => {
            setError('添付ファイルを確認してください。');
            setFieldErrors({ file: localError });
          });
          focusErrorSummary();
          return false;
        }
        attachedId = await uploadFile(taskId, file);
        attachedName = file.name;
        setFileId(attachedId);
        setPendingFileName(file.name);
        setFile(null);
        const fileInput = document.getElementById('answer-file');
        if (fileInput instanceof HTMLInputElement) fileInput.value = '';
      }

      // 送った内容。送信中に入力が続いても、保存できたのはこの値なので基準はこれにする
      const sent = { text: answerText, selected, comment };
      const saved = await api.post<{ submittedAt: string }>(`/api/tasks/${taskId}/submit`, {
        submissionType: submissionFormat,
        textValue: submissionFormat === 'text' ? sent.text : null,
        selectedValue: submissionFormat === 'select' ? sent.selected : null,
        fileId: submissionFormat === 'file' ? attachedId : null,
        comment: sent.comment.trim() || null,
        draft,
        baseSubmittedAt: baseAt,
        baseReviewStatus: baseStatus,
      });

      if (draft) {
        setBaseAt(saved.submittedAt);
        setBaseStatus('draft');
        // 一時保存はその場に留まる。保存済みの内容をサーバーから取り直す。
        if (submissionFormat === 'file' && attachedId) {
          setSavedFileName(attachedName);
          setPendingFileName(null);
        }
        setBaseline(sent);
        setNotice('入力中の内容を保存しました。あとから続きを入力できます。');
        router.refresh();
      } else {
        // 提出は一覧へ戻り、一覧の上で「提出しました」を知らせる（一時保存と扱いをそろえる）
        router.push(submittedListHref(taskId));
        router.refresh();
      }
      return true;
    } catch (caught) {
      // 4-3 エラー表示規約: 権限エラー・不存在は P04 へ遷移する。
      // プランナーが宿題を「対応不要」にした直後の提出などがここに来る。
      let navigated = false;
      flushSync(() => {
        navigated = handleApiError(caught, router, {
          onSummary: setError,
          onFieldErrors: setFieldErrors,
        });
      });
      if (!navigated) focusErrorSummary();
      return false;
    } finally {
      setBusy(false);
    }
  }

  /**
   * 確認から「保存して戻る」。先に確認を閉じ、失敗したときに背面のエラー要約へフォーカスを移せるようにする。
   * 失敗したら入力はそのまま残り、もう一度「一時保存」や「戻る」から試せる。
   */
  async function saveAndGoBack() {
    setConfirmingBack(false);
    if (await send(true)) goBack();
  }

  /**
   * 入力し直した項目のエラーを消す。消すと aria-invalid／aria-describedby も外れる。
   * 項目のエラーがすべて無くなったら上部の要約も消す（残すと直っていないように見える）。
   */
  function clearFieldErrors(...keys: string[]) {
    if (!keys.some((key) => fieldErrors[key])) return;
    setFieldErrors((current) => {
      const rest = { ...current };
      for (const key of keys) delete rest[key];
      return rest;
    });
    if (Object.keys(fieldErrors).every((key) => keys.includes(key))) setError(null);
  }

  /** エラーがあるときだけ入力欄に付ける属性。 */
  function errorProps(...keys: string[]) {
    const key = keys.find((k) => fieldErrors[k]);
    if (!key) return {};
    return { 'aria-invalid': true, 'aria-describedby': FIELD_TARGETS[key]!.errorId } as const;
  }

  // 選択肢のエラーから移る先。ラジオは矢印キーで選び直すので、選択中の選択肢（無ければ先頭）へ。
  const choiceTargetId = `answer-choice-${Math.max(0, choices.indexOf(selected))}`;

  // 要約に並べる「項目名: エラー文」。同じ入力欄（file と fileId）は1件にまとめる。
  const summaryItems = Object.entries(fieldErrors)
    .filter(([key]) => FIELD_TARGETS[key])
    .map(([key, message]) => ({
      ...FIELD_TARGETS[key]!,
      ...(key === 'selectedValue' ? { inputId: choiceTargetId } : {}),
      message,
    }))
    .filter((item, index, all) => all.findIndex((i) => i.inputId === item.inputId) === index);

  // 提出済みの宿題では「今プランナーに届いている添付」、未提出なら一時保存した添付。
  const attachedLabel = resubmission ? '提出済みの添付' : '現在の添付';

  // 受入形式から accept を組み立てる。拡張子と MIME の両方を並べる。
  const accept = allowedFileTypes
    .flatMap((type) => [`.${type}`, ...FILE_TYPE_MIME[type]])
    .join(',');

  return (
    <form
      method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void send(false);
      }}
      className="flex flex-col gap-3"
    >
      {/* 送信に失敗したらここへフォーカスを移す。項目のエラーは該当欄へ移れるリンクで示す。
          エラーが無いときは要素ごと出さない（空の要素でフォームの上に余白ができないように）。
          フォーカスで読み上げるので、要約の role="alert" は外して二重に読まれないようにする。
          フォーカスは送信ボタンをマウスで押した後でも移るため、focus-visible ではなく focus で枠を出す。 */}
      {error && (
        <div
          id={ERROR_SUMMARY_ID}
          tabIndex={-1}
          className="rounded-field focus:outline-2 focus:outline-offset-2 focus:outline-primary"
        >
          <ErrorSummary message={error} announce={false} />
          {summaryItems.length > 0 && (
            <ul className="mb-3 flex flex-col gap-1 text-label">
              {summaryItems.map((item) => (
                <li key={item.inputId}>
                  <a
                    href={`#${item.inputId}`}
                    className="text-danger underline"
                    onClick={(event) => {
                      event.preventDefault();
                      document.getElementById(item.inputId)?.focus();
                    }}
                  >
                    {item.label}: {item.message}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* 保存した後に入力し直したら「保存しました」を残さず、未保存であることに切り替える（#407）。
          同じ role="status" の領域で文言を差し替え、変わったことを読み上げで伝える。 */}
      {(edited || notice) && (
        <div role="status" className={edited ? 'banner-warning' : 'banner-info'}>
          <span>
            {edited
              ? `未保存の変更があります。${
                  canSaveDraft ? '「一時保存」' : `「${submitLabel}」`
                }を押すまで保存されません。`
              : notice}
          </span>
        </div>
      )}

      {sheet && bgmAnswer && (
        <div>
          <BgmSheetField
            config={sheet}
            value={bgmAnswer}
            onChange={(next) => {
              setBgmAnswer(next);
              clearFieldErrors('textValue');
            }}
            legacyText={legacyText}
            invalid={!!fieldErrors.textValue}
            errorId="answer-text-error"
          />
          <FieldError id="answer-text-error" message={fieldErrors.textValue} />
        </div>
      )}

      {listConfig && listAnswer && (
        <div>
          <ListSheetField
            config={listConfig}
            value={listAnswer}
            onChange={(next) => {
              setListAnswer(next);
              clearFieldErrors('textValue');
            }}
            legacyText={legacyText}
            invalid={!!fieldErrors.textValue}
            errorId="answer-text-error"
          />
          <FieldError id="answer-text-error" message={fieldErrors.textValue} />
        </div>
      )}

      {submissionFormat === 'text' && !sheet && !listConfig && linkAnswer && (
        <div>
          <label className="field-label" htmlFor="answer-text">
            {linkAnswer.label}
          </label>
          <input
            id="answer-text"
            type="url"
            inputMode="url"
            className="field"
            maxLength={LINK_ANSWER_MAX_LENGTH}
            placeholder="https://"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              clearFieldErrors('textValue');
            }}
            {...errorProps('textValue')}
          />
          {linkAnswer.hint && <p className="mt-1 text-label text-text-muted">{linkAnswer.hint}</p>}
          <FieldError id="answer-text-error" message={fieldErrors.textValue} />
        </div>
      )}

      {submissionFormat === 'text' && !sheet && !listConfig && !linkAnswer && (
        <div>
          <label className="field-label" htmlFor="answer-text">
            回答
          </label>
          <textarea
            id="answer-text"
            className="field min-h-32"
            maxLength={INPUT_LIMITS.answerText}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              clearFieldErrors('textValue');
            }}
            {...errorProps('textValue')}
          />
          <p className="mt-1 text-right text-label text-text-muted">
            {text.length} / {INPUT_LIMITS.answerText}
          </p>
          <FieldError id="answer-text-error" message={fieldErrors.textValue} />
        </div>
      )}

      {submissionFormat === 'select' && (
        // エラーは各ラジオではなくグループに付ける（矢印キーで移るたびに読まれないように）。
        // role="radiogroup" でも名前は legend から取れるよう aria-labelledby で明示する。
        <fieldset
          role="radiogroup"
          aria-labelledby="answer-choice-legend"
          {...errorProps('selectedValue')}
        >
          <legend id="answer-choice-legend" className="field-label">
            回答
          </legend>
          <div className="flex flex-col gap-2">
            {choices.map((choice, index) => {
              const checked = selected === choice;
              const detail = choiceDetails[choice];
              const detailId = `answer-choice-${index}-detail`;
              // 選択中は枠を太く・色を変えるうえで「選択中」の文字も出す（色だけに頼らない）。
              // native radio はそのまま残し、キーボード操作とフォーカス表示を保つ。
              // 内容の説明は label の外に置き（リンクを label に入れない）、aria-describedby で結ぶ。
              return (
                <div
                  key={choice}
                  className={`card text-base ${
                    checked ? 'border-primary bg-info-bg ring-1 ring-primary' : ''
                  }`}
                >
                  <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
                    <input
                      id={`answer-choice-${index}`}
                      type="radio"
                      name="answer-choice"
                      value={choice}
                      checked={checked}
                      aria-describedby={detail ? detailId : undefined}
                      onChange={() => {
                        setSelected(choice);
                        clearFieldErrors('selectedValue');
                      }}
                      className="accent-primary"
                    />
                    <span className={`flex-1 ${checked ? 'font-bold' : ''}`}>{choice}</span>
                    {checked && <span className="badge bg-primary text-white">選択中</span>}
                  </label>
                  {detail && (
                    <div className="mt-2 pl-7">
                      <ChoiceDetailView detail={detail} id={detailId} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <FieldError id="answer-choice-error" message={fieldErrors.selectedValue} />
        </fieldset>
      )}

      {submissionFormat === 'file' && (
        <div>
          <p className="field-label" id="answer-file-label">
            写真・画像（{allowedFileTypes.map((type) => type.toUpperCase()).join('・')}
            ／1件5MBまで）
          </p>
          {/*
            ブラウザ標準の欄は「Choose File／No file chosen」と英語で出るため、input は見た目だけ隠し
            日本語のボタン（label）から開く。input は sr-only なのでフォーカス・キーボード操作はそのまま効き、
            フォーカス中はボタン側に枠を出す（peer-focus-visible）。
          */}
          <div className="card flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="answer-file"
                type="file"
                accept={accept}
                className="peer sr-only"
                disabled={busy}
                aria-labelledby="answer-file-label answer-file-button"
                onChange={(event) => {
                  const chosen = event.target.files?.[0] ?? null;
                  setFile(chosen);
                  setNotice(null);
                  // 選び直した時点で、ファイルについての指摘と上部のサマリを消す。
                  // 残したままだと「選んだのにまだ直っていない」ように見える。
                  if (!chosen) return;
                  clearFieldErrors('file', 'fileId');
                  // 形式や大きさの誤りは、提出を押す前にその欄へ出す（#534）
                  const problem = validateFile(chosen, allowedFileTypes);
                  if (problem) setFieldErrors((current) => ({ ...current, file: problem }));
                }}
                {...errorProps('file', 'fileId')}
              />
              <label
                id="answer-file-button"
                htmlFor="answer-file"
                className="btn-secondary w-auto cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary"
              >
                {file || savedFileName || pendingFileName ? '別の写真を選ぶ' : '写真を選ぶ'}
              </label>
              <span className="text-body text-text-secondary" aria-live="polite">
                {file ? (
                  <>
                    {savedFileName ? '差し替え候補: ' : ''}
                    {file.name}（{formatFileSize(file.size)}）
                  </>
                ) : pendingFileName ? (
                  <>
                    {pendingFileName}
                    {busy ? '（送信中）' : '（未保存・再試行できます）'}
                  </>
                ) : savedFileName ? (
                  <>
                    {attachedLabel}: {savedFileName}
                  </>
                ) : (
                  <span className="text-text-muted">まだ選んでいません</span>
                )}
              </span>
            </div>
            {file && !fieldErrors.file && <ImagePreview file={file} />}
          </div>
          {/* 添付名は上の1か所にだけ出し、ここでは差し替えの扱いだけを補う（#300）。
              差し替え候補があるときだけ、確定するまで変わらない今の添付を並べて示す。 */}
          {savedFileName && (file || pendingFileName) && (
            <p className="mt-1 text-label text-text-muted">
              {attachedLabel}: {savedFileName}
              {resubmission
                ? `（「${submitLabel}」を押すまで変わりません）`
                : '（保存か提出をするまで変わりません）'}
            </p>
          )}
          {savedFileName && !file && !pendingFileName && (
            <p className="mt-1 text-label text-text-muted">
              {resubmission
                ? `差し替えるときだけ写真を選び、「${submitLabel}」を押してください。`
                : '選び直さなければこのまま提出されます。'}
            </p>
          )}
          <FieldError id="answer-file-error" message={fieldErrors.file ?? fieldErrors.fileId} />
        </div>
      )}

      {/* 確認のみの宿題にも、質問や気づきを添える任意の欄を出す。「確認しました」と一緒にプランナーへ届く */}
      <div>
        <label className="field-label" htmlFor="answer-comment">
          {submissionFormat === 'none' ? 'ご質問・ひとこと（任意）' : '補足（任意）'}
        </label>
        <textarea
          id="answer-comment"
          className="field min-h-20"
          maxLength={INPUT_LIMITS.textArea}
          value={comment}
          onChange={(event) => {
            setComment(event.target.value);
            clearFieldErrors('comment');
          }}
          {...errorProps('comment')}
        />
        <FieldError id="answer-comment-error" message={fieldErrors.comment} />
      </div>

      <div className="mt-1 flex flex-col gap-[10px]">
        <button type="submit" className="btn-primary" disabled={busy || !hydrated}>
          {busy ? '送信中…' : submitLabel}
        </button>
        {/* 確認のみの宿題には保存すべき入力が無いので一時保存を出さない（表4-13） */}
        {submissionFormat !== 'none' && canSaveDraft && (
          <button
            type="button"
            className="btn-secondary"
            disabled={busy || !hydrated}
            onClick={() => void send(true)}
          >
            一時保存
          </button>
        )}
        <Link
          ref={backLinkRef}
          href={backHref}
          className="btn-ghost self-center"
          onClick={(event) => {
            // 変更が無ければそのまま戻る。未保存の変更があるときは、戻る前に保存するか選んでもらう
            if (!dirty || busy) return;
            event.preventDefault();
            setConfirmingBack(true);
          }}
        >
          戻る
        </Link>
      </div>

      <Modal
        open={confirmingBack}
        labelledBy="unsaved-back-title"
        onClose={() => setConfirmingBack(false)}
        initialFocusRef={keepEditingRef}
        returnFocusRef={backLinkRef}
      >
        <h2 id="unsaved-back-title" className="section-head">
          保存していない変更があります
        </h2>
        <p className="text-body text-text-secondary">
          {canSaveDraft
            ? 'このまま戻ると、入力し直した内容は失われます。'
            : `提出済みの内容を変えるときは「${submitLabel}」を押してください。このまま戻ると、入力し直した内容は失われます。`}
        </p>
        <div className="flex flex-col gap-[10px]">
          {canSaveDraft && (
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void saveAndGoBack()}
            >
              保存して戻る
            </button>
          )}
          <button
            ref={keepEditingRef}
            type="button"
            className="btn-secondary"
            onClick={() => setConfirmingBack(false)}
          >
            編集を続ける
          </button>
          <button
            type="button"
            className="btn-ghost self-center"
            onClick={() => {
              setConfirmingBack(false);
              goBack();
            }}
          >
            保存せずに戻る
          </button>
        </div>
      </Modal>
    </form>
  );
}

/** 選んだ画像をブラウザ内でプレビュー表示する。 */
function ImagePreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (typeof FileReader === 'undefined') return;
    let active = true;
    const reader = new FileReader();
    reader.onload = () => {
      if (active && typeof reader.result === 'string') setUrl(reader.result);
    };
    reader.readAsDataURL(file);
    return () => {
      active = false;
      reader.abort();
    };
  }, [file]);

  if (!url) return null;
  return (
    <div className="overflow-hidden rounded-field border border-border-light bg-field-filled-bg">
      {/* eslint-disable-next-line @next/next/no-img-element -- ブラウザ内で選んだ File の一時プレビューのため */}
      <img
        src={url}
        alt={`選択した写真のプレビュー: ${file.name}`}
        className="max-h-64 w-full object-contain"
      />
    </div>
  );
}
