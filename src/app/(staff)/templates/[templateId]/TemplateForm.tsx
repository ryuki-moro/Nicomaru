/**
 * T02 宿題テンプレート登録・編集フォーム（admin）。
 *
 * 正本: 基本設計書 Version 1.2 4-3 表4-17。
 * ここは入力と表示だけを持ち、値域・表示名は @/lib/constants を単一ソースとする（12-2）。
 */
'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ErrorSummary, FieldError } from '@/components/ui/ErrorSummary';
import {
  BGM_SHEET_EXAMPLE,
  bgmSheetOf,
  bgmSheetToLines,
  linesToBgmSheet,
  type BgmSheetLines,
} from '@/lib/bgm-sheet';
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
} from '@/lib/constants';
import { CHOICE_DETAIL_MAX_LENGTH, compactChoiceDetails } from '@/lib/choice-details';
import type { ErrorCode, ErrorDetail } from '@/lib/errors';
import { linkAnswerOf, linkAnswerProblem } from '@/lib/link-answer';
import {
  LIST_SHEET_EXAMPLE,
  LIST_SHEET_LIMITS,
  linesToListSheet,
  listSheetOf,
  listSheetToLines,
  type ListSheetLines,
} from '@/lib/list-sheet';

type TextInputMode = 'free' | 'list' | 'bgm' | 'link';

type ChoiceDetailDrafts = Record<string, { description: string; url: string }>;

/** 保存済みの choiceDetails を、編集用の文字列の組に戻す（壊れた値は空欄にする） */
function choiceDetailDraftsOf(options: Record<string, unknown> | undefined): ChoiceDetailDrafts {
  const raw = options?.choiceDetails;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const drafts: ChoiceDetailDrafts = {};
  for (const [choice, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const { description, url } = entry as { description?: unknown; url?: unknown };
    drafts[choice] = {
      description: typeof description === 'string' ? description : '',
      url: typeof url === 'string' ? url : '',
    };
  }
  return drafts;
}

/**
 * Server Action の戻り値。6-5-1 のエラーコードと details[] をそのまま運び、
 * 画面側が「項目直下」「フォーム上部」「P04 へ遷移」を出し分けられる形にする。
 */
export type SaveTemplateResult =
  | { ok: true; id: string }
  | { ok: false; code: ErrorCode; message: string; details: ErrorDetail[] };

export interface TemplateFormInitial {
  name: string;
  description: string;
  submissionFormat: SubmissionFormat;
  allowedFileTypes: AllowedFileType[];
  choices: string[];
  /** 保存済みの default_options。この画面で編集する項目以外は触らずに引き継ぐ */
  defaultOptions?: Record<string, unknown>;
  dueOffsetDays: string;
  importance: Importance;
  isRequired: boolean;
  active: boolean;
}

interface Props {
  mode: 'new' | 'edit';
  initial: TemplateFormInitial;
  save: (values: unknown) => Promise<SaveTemplateResult>;
}

export function TemplateForm({ mode, initial, save }: Props) {
  const router = useRouter();

  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [submissionFormat, setSubmissionFormat] = useState<SubmissionFormat>(
    initial.submissionFormat,
  );
  const [allowedFileTypes, setAllowedFileTypes] = useState<AllowedFileType[]>(
    initial.allowedFileTypes,
  );
  const [choicesText, setChoicesText] = useState(initial.choices.join('\n'));
  const initialSheet = bgmSheetOf(initial.defaultOptions);
  const initialListSheet = listSheetOf(initial.defaultOptions);
  const initialLinkAnswer = linkAnswerOf(initial.defaultOptions);
  const [textMode, setTextMode] = useState<TextInputMode>(
    initialSheet ? 'bgm' : initialListSheet ? 'list' : initialLinkAnswer ? 'link' : 'free',
  );
  const [sheetLines, setSheetLines] = useState<BgmSheetLines>(bgmSheetToLines(initialSheet));
  const sheetPreview =
    textMode === 'bgm' ? bgmSheetOf({ bgmSheet: linesToBgmSheet(sheetLines) }) : null;
  const setSheetLine = (key: keyof BgmSheetLines, value: string) =>
    setSheetLines((current) => ({ ...current, [key]: value }));
  const [listLines, setListLines] = useState<ListSheetLines>(listSheetToLines(initialListSheet));
  const listPreview =
    textMode === 'list' ? listSheetOf({ listSheet: linesToListSheet(listLines) }) : null;
  const setListLine = (key: keyof ListSheetLines, value: string) =>
    setListLines((current) => ({ ...current, [key]: value }));
  const [linkLabel, setLinkLabel] = useState(initialLinkAnswer?.label ?? '');
  const [linkHint, setLinkHint] = useState(initialLinkAnswer?.hint ?? '');
  const [dueOffsetDays, setDueOffsetDays] = useState(initial.dueOffsetDays);
  const [importance, setImportance] = useState<Importance>(initial.importance);
  const [isRequired, setIsRequired] = useState(initial.isRequired);
  const [active, setActive] = useState(initial.active);

  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const choices = choicesText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  // 選択肢ごとの内容（料理コースの品目、引出物のカタログなど）。選択肢の名前をキーに持つ
  const [choiceDetails, setChoiceDetails] = useState<ChoiceDetailDrafts>(
    choiceDetailDraftsOf(initial.defaultOptions),
  );
  const setChoiceDetail = (choice: string, key: 'description' | 'url', value: string) =>
    setChoiceDetails((current) => ({
      ...current,
      [choice]: {
        description: current[choice]?.description ?? '',
        url: current[choice]?.url ?? '',
        [key]: value,
      },
    }));
  const choiceDetailsError =
    fieldErrors.choiceDetails ??
    Object.entries(fieldErrors).find(([key]) => key.includes('choiceDetails'))?.[1];

  const toggleFileType = (type: AllowedFileType) => {
    setAllowedFileTypes((current) =>
      current.includes(type) ? current.filter((t) => t !== type) : [...current, type],
    );
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSummary(null);
    setFieldErrors({});

    // 数値は空文字だと 0 に化けるため、サーバーへ送る前にここで弾く（4-3 エラー表示規約）
    const offset = Number(dueOffsetDays);
    if (dueOffsetDays.trim() === '' || !Number.isInteger(offset) || offset < 0) {
      setFieldErrors({ dueOffsetDays: '0以上の整数で入力してください' });
      return;
    }

    const bgmSheet =
      submissionFormat === 'text' && textMode === 'bgm' ? linesToBgmSheet(sheetLines) : null;
    if (submissionFormat === 'text' && textMode === 'bgm' && !bgmSheet) {
      setFieldErrors({ bgmSheet: 'シーンを1行以上入力してください' });
      return;
    }
    const listSheet =
      submissionFormat === 'text' && textMode === 'list' ? linesToListSheet(listLines) : null;
    if (submissionFormat === 'text' && textMode === 'list' && !listSheet) {
      setFieldErrors({ listSheet: '入力項目を1行以上入力してください' });
      return;
    }
    const linkAnswer =
      submissionFormat === 'text' && textMode === 'link'
        ? {
            label: linkLabel.trim() || '共有リンク（URL）',
            ...(linkHint.trim() ? { hint: linkHint.trim() } : {}),
          }
        : null;
    const details =
      submissionFormat === 'select' ? compactChoiceDetails(choiceDetails, choices) : {};
    const badLink = Object.entries(details).find(
      ([, detail]) => detail.url && linkAnswerProblem(detail.url) !== null,
    );
    if (badLink) {
      setFieldErrors({
        choiceDetails: `「${badLink[0]}」のリンクは「https://」から始まるURLを入力してください`,
      });
      return;
    }
    // 提出フォーマットに関係ない値を送ると DB のスナップショット（6-6-2）が汚れるため、
    // この画面で編集する項目は形式に合うときだけ入れ、それ以外の値はそのまま引き継ぐ
    const keptOptions = Object.fromEntries(
      Object.entries(initial.defaultOptions ?? {}).filter(
        ([key]) =>
          key !== 'choices' &&
          key !== 'choiceDetails' &&
          key !== 'bgmSheet' &&
          key !== 'listSheet' &&
          key !== 'linkAnswer',
      ),
    );
    const defaultOptions = {
      ...keptOptions,
      ...(submissionFormat === 'select' ? { choices } : {}),
      ...(Object.keys(details).length > 0 ? { choiceDetails: details } : {}),
      ...(bgmSheet ? { bgmSheet } : {}),
      ...(listSheet ? { listSheet } : {}),
      ...(linkAnswer ? { linkAnswer } : {}),
    };

    setSaving(true);
    const result = await save({
      name,
      description: description.trim() === '' ? null : description,
      submissionFormat,
      allowedFileTypes: submissionFormat === 'file' ? allowedFileTypes : [],
      defaultOptions,
      dueOffsetDays: offset,
      importance,
      isRequired,
      active,
    });
    setSaving(false);

    if (result.ok) {
      // 新規登録なら一覧の上で結果とプランへの追加を案内する（#791）
      router.push(mode === 'new' ? `/templates?created=${result.id}` : '/templates');
      router.refresh();
      return;
    }

    // 4-3 エラー表示規約: 権限エラー・不存在は P04 へ遷移する
    if (result.code === 'FORBIDDEN' || result.code === 'NOT_FOUND') {
      router.push(`/error?code=${result.code === 'FORBIDDEN' ? '403' : '404'}`);
      return;
    }

    setSummary(result.message);
    const map: Record<string, string> = {};
    for (const detail of result.details) map[detail.field] ??= detail.reason;
    setFieldErrors(map);
  };

  return (
    <form method="post" onSubmit={handleSubmit} noValidate className="card space-y-4">
      <ErrorSummary message={summary} />

      <div>
        <label className="field-label" htmlFor="template-name">
          やることの名前（必須）
        </label>
        <input
          id="template-name"
          className="field"
          value={name}
          maxLength={INPUT_LIMITS.shortText}
          onChange={(e) => setName(e.target.value)}
          required
          aria-invalid={fieldErrors.name ? true : undefined}
        />
        <FieldError message={fieldErrors.name} />
      </div>

      <div>
        <label className="field-label" htmlFor="template-description">
          説明（任意・{INPUT_LIMITS.templateDescription}字以内）
        </label>
        <textarea
          id="template-description"
          className="field"
          rows={4}
          value={description}
          maxLength={INPUT_LIMITS.templateDescription}
          onChange={(e) => setDescription(e.target.value)}
        />
        <FieldError message={fieldErrors.description} />
      </div>

      <div>
        <label className="field-label" htmlFor="template-format">
          提出フォーマット（必須）
        </label>
        <select
          id="template-format"
          className="field"
          value={submissionFormat}
          onChange={(e) => setSubmissionFormat(e.target.value as SubmissionFormat)}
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

      {submissionFormat === 'file' && (
        <fieldset>
          <legend className="field-label">受入画像形式（1つ以上）</legend>
          <div className="flex flex-wrap gap-4">
            {ALLOWED_FILE_TYPES.map((type) => (
              <label key={type} className="flex items-center gap-2 text-body">
                <input
                  type="checkbox"
                  checked={allowedFileTypes.includes(type)}
                  onChange={() => toggleFileType(type)}
                />
                {type.toUpperCase()}
              </label>
            ))}
          </div>
          <FieldError message={fieldErrors.allowedFileTypes} />
        </fieldset>
      )}

      {submissionFormat === 'select' && (
        <div>
          <label className="field-label" htmlFor="template-choices">
            選択肢（1行に1つ）
          </label>
          <textarea
            id="template-choices"
            className="field"
            rows={4}
            value={choicesText}
            placeholder={'和装\n洋装\n未定'}
            onChange={(e) => setChoicesText(e.target.value)}
          />
          <FieldError message={fieldErrors.defaultOptions} />
          <div className="mt-2 text-caption text-text-muted">
            <p>保存される選択肢（{choices.length}件）</p>
            {choices.length === 0 ? (
              <p>選択肢がありません。1行に1つ入力してください。</p>
            ) : (
              <ol className="list-inside list-decimal">
                {choices.map((choice, index) => (
                  <li key={index} className="break-words">
                    {choice}
                  </li>
                ))}
              </ol>
            )}
          </div>

          {choices.length > 0 && (
            <details className="mt-3" open={Object.keys(choiceDetails).length > 0}>
              <summary className="min-h-11 cursor-pointer py-3 text-body font-medium text-text-primary">
                選択肢ごとの内容（任意）
              </summary>
              <p className="mt-1 text-caption text-text-muted">
                料理コースの品目や価格、引出物の内容などを書くと、新郎新婦が選ぶ画面に表示されます。
                カタログなどのページがあればリンクも添えられます。選択肢の名前を変えたら、内容も入れ直してください。
              </p>
              <div className="mt-2 space-y-3">
                {choices.map((choice, index) => (
                  <fieldset key={choice} className="rounded-card border border-border-light p-3">
                    <legend className="px-1 text-body font-bold text-text-primary">{choice}</legend>
                    <label className="field-label" htmlFor={`choice-detail-${index}`}>
                      内容（品目・価格など）
                    </label>
                    <textarea
                      id={`choice-detail-${index}`}
                      className="field"
                      rows={3}
                      maxLength={CHOICE_DETAIL_MAX_LENGTH}
                      value={choiceDetails[choice]?.description ?? ''}
                      onChange={(e) => setChoiceDetail(choice, 'description', e.target.value)}
                    />
                    <label className="field-label mt-2" htmlFor={`choice-url-${index}`}>
                      詳しい内容のリンク（https://…）
                    </label>
                    <input
                      id={`choice-url-${index}`}
                      type="url"
                      inputMode="url"
                      className="field"
                      value={choiceDetails[choice]?.url ?? ''}
                      onChange={(e) => setChoiceDetail(choice, 'url', e.target.value)}
                    />
                  </fieldset>
                ))}
              </div>
              <FieldError message={choiceDetailsError} />
            </details>
          )}
        </div>
      )}

      {submissionFormat === 'text' && (
        <fieldset className="space-y-3">
          <legend className="field-label">入力の形</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ['free', '自由記述（文章）'],
                ['list', 'リスト入力（一覧を追加・編集）'],
                ['bgm', 'BGMシート（シーンごとに曲を選択）'],
                ['link', '共有リンク（URLを貼り付け）'],
              ] as const
            ).map(([modeKey, label]) => (
              <label key={modeKey} className="check-row">
                <input
                  type="radio"
                  name="template-text-mode"
                  checked={textMode === modeKey}
                  onChange={() => setTextMode(modeKey)}
                  className="accent-primary"
                />
                {label}
              </label>
            ))}
          </div>

          {textMode === 'list' && (
            <div className="space-y-3 rounded-card border border-border-light p-3">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setListLines(LIST_SHEET_EXAMPLE)}
              >
                定番の例を入れる
              </button>
              <div>
                <label className="field-label" htmlFor="list-item-label">
                  1件の呼び名（任意・例：持ち込みアイテム）
                </label>
                <input
                  id="list-item-label"
                  className="field"
                  maxLength={LIST_SHEET_LIMITS.itemLabel}
                  value={listLines.itemLabel}
                  placeholder="項目"
                  onChange={(e) => setListLine('itemLabel', e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="list-columns">
                  入力項目（1行に1つ。「項目名｜入力例｜必須」。必須の省略は任意）
                </label>
                <textarea
                  id="list-columns"
                  className="field"
                  rows={5}
                  value={listLines.columns}
                  placeholder={
                    '品目｜例：ウェルカムボード｜必須\n数量｜例：1個｜必須\n備考｜例：受付に設置'
                  }
                  onChange={(e) => setListLine('columns', e.target.value)}
                  aria-invalid={fieldErrors.listSheet ? true : undefined}
                />
                <FieldError message={fieldErrors.listSheet} />
              </div>
              <div>
                <label className="field-label" htmlFor="list-max-rows">
                  最大件数（1〜{LIST_SHEET_LIMITS.maxRows}件）
                </label>
                <input
                  id="list-max-rows"
                  type="number"
                  min={1}
                  max={LIST_SHEET_LIMITS.maxRows}
                  inputMode="numeric"
                  className="field w-32"
                  value={listLines.maxRows}
                  onChange={(e) => setListLine('maxRows', e.target.value)}
                />
              </div>
              <p className="text-caption text-text-muted" aria-live="polite">
                保存される内容: 入力項目 {listPreview?.columns.length ?? 0}列・最大{' '}
                {listPreview?.maxRows ?? LIST_SHEET_LIMITS.defaultMaxRows}件
              </p>
            </div>
          )}

          {textMode === 'bgm' && (
            <div className="space-y-3 rounded-card border border-border-light p-3">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setSheetLines(BGM_SHEET_EXAMPLE)}
              >
                定番の例を入れる
              </button>
              <div>
                <label className="field-label" htmlFor="bgm-scenes">
                  シーン（進行順に1行に1つ。「シーン名｜曲選びのヒント」）
                </label>
                <textarea
                  id="bgm-scenes"
                  className="field"
                  rows={6}
                  value={sheetLines.scenes}
                  placeholder={'ゲスト入場｜明るく落ち着いた曲\n新郎新婦入場\n退場'}
                  onChange={(e) => setSheetLine('scenes', e.target.value)}
                  aria-invalid={fieldErrors.bgmSheet ? true : undefined}
                />
                <FieldError message={fieldErrors.bgmSheet} />
              </div>
              <div>
                <label className="field-label" htmlFor="bgm-plans">
                  BGMプラン（任意。「プラン名｜指定できる曲数｜説明」。曲数は 0
                  でおまかせ、空で上限なし）
                </label>
                <textarea
                  id="bgm-plans"
                  className="field"
                  rows={3}
                  value={sheetLines.plans}
                  placeholder={'おまかせプラン｜0｜会場が選びます\nセレクトプラン｜5'}
                  onChange={(e) => setSheetLine('plans', e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="bgm-suggestions">
                  おすすめの候補曲（任意。「シーン名｜曲名｜アーティスト」。全シーンに出すときはシーン名を＊）
                </label>
                <textarea
                  id="bgm-suggestions"
                  className="field"
                  rows={6}
                  value={sheetLines.suggestions}
                  placeholder={'ゲスト入場｜カノン｜パッヘルベル\n＊｜ジュ・トゥ・ヴ｜サティ'}
                  onChange={(e) => setSheetLine('suggestions', e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="bgm-tone">
                  会場の雰囲気に合う曲調の提案（任意）
                </label>
                <textarea
                  id="bgm-tone"
                  className="field"
                  rows={2}
                  maxLength={200}
                  value={sheetLines.tone}
                  onChange={(e) => setSheetLine('tone', e.target.value)}
                />
              </div>
              <p className="text-caption text-text-muted" aria-live="polite">
                保存される内容: シーン {sheetPreview?.scenes.length ?? 0}件・プラン{' '}
                {sheetPreview?.plans.length ?? 0}件・候補曲 {sheetPreview?.suggestions.length ?? 0}
                件
                {sheetPreview &&
                  sheetLines.suggestions.split('\n').filter((l) => l.trim()).length >
                    sheetPreview.suggestions.length &&
                  '（シーン名が一致しない候補曲は保存されません）'}
              </p>
            </div>
          )}

          {textMode === 'link' && (
            <div className="space-y-3 rounded-card border border-border-light p-3">
              <div>
                <label className="field-label" htmlFor="link-label">
                  入力欄の見出し（任意）
                </label>
                <input
                  id="link-label"
                  className="field"
                  maxLength={INPUT_LIMITS.shortText}
                  placeholder="共有リンク（URL）"
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="link-hint">
                  補足（任意・有効期限の注意など）
                </label>
                <input
                  id="link-hint"
                  className="field"
                  maxLength={200}
                  value={linkHint}
                  onChange={(e) => setLinkHint(e.target.value)}
                />
              </div>
            </div>
          )}
        </fieldset>
      )}

      <div>
        <label className="field-label" htmlFor="template-offset">
          逆算日数（必須・挙式日から何日前を期限とするか）
        </label>
        <input
          id="template-offset"
          className="field"
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
          value={dueOffsetDays}
          onChange={(e) => setDueOffsetDays(e.target.value)}
          required
          aria-invalid={fieldErrors.dueOffsetDays ? true : undefined}
        />
        <FieldError message={fieldErrors.dueOffsetDays} />
      </div>

      <div>
        <label className="field-label" htmlFor="template-importance">
          重要度（必須）
        </label>
        <select
          id="template-importance"
          className="field"
          value={importance}
          onChange={(e) => setImportance(e.target.value as Importance)}
          required
        >
          {IMPORTANCE_LEVELS.map((level) => (
            <option key={level} value={level}>
              {IMPORTANCE_LABEL[level]}
            </option>
          ))}
        </select>
        <p className="mt-1 text-label text-text-muted">
          「重要」以上はプランナー側で遅れそうな案件を見つける判定に使われます。
        </p>
        <FieldError message={fieldErrors.importance} />
      </div>

      <label className="check-row">
        <input
          type="checkbox"
          checked={isRequired}
          onChange={(e) => setIsRequired(e.target.checked)}
        />
        必須提出物にする
      </label>

      <div>
        <label className="check-row">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          利用中にする
        </label>
        <p className="mt-1 text-label text-text-muted">
          オフにすると、これから登録する案件には割り当てられなくなります。
          すでに割り当て済みの案件のやることはそのまま残ります。
        </p>
      </div>

      <div className="flex gap-3 pt-2">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? '保存しています…' : mode === 'new' ? '登録する' : '変更を保存'}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={saving}
          onClick={() => router.push('/templates')}
        >
          キャンセル
        </button>
      </div>
    </form>
  );
}
