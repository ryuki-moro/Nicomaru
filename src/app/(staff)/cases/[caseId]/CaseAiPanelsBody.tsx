/**
 * K02 案件詳細の AI拡張パネルの中身（Issue #118、9-8 リスケ / 9-9 引継ぎ / 9-10 テンプレート案）。
 * 見出しと開閉は CaseAiPanels.tsx が持ち、この中身は開いたときに初めて読み込む。
 *
 * 正本: 基本設計書 7-5。いずれも「案を出すだけ」で、登録・送信は行わない（7-1）。リスケ案の期限変更だけは、プランナーが日付を確認して押したときに限り既存の期限変更APIで反映する。
 * サーバー側で計算したルール結果（フォールバック）を最初から表示し、
 * AI ワーカーが居る場合はジョブ結果で上書きできるようにする二段構えにする。
 * これによりワーカー未起動のデモでも、各機能の意味と出力の形を確認できる。
 *
 * AIが使えない旨は各案に繰り返さず、開いた先頭に1回だけ出す。
 * 日程の変更案は、遅れているやることが無く AI にも頼めないときは出さない
 * （ルール計算の結果が空で、日数の入力も使い道が無いため）。
 */
'use client';

import { useRouter } from 'next/navigation';
import Link from '@/components/Link';
import { useState } from 'react';

import { AiHeading, AiJobState, AiUnavailable } from '@/components/ai/AiNotice';
import { useAiJob, type AiJobView } from '@/components/ai/useAiJob';
import { FieldError } from '@/components/ui/ErrorSummary';
import { adoptedOutput } from '@/lib/ai/assist';
import type { HandoverSummaryOutput } from '@/lib/ai/handover';
import type { ReschedulePlanOutput, RescheduleShift } from '@/lib/ai/reschedule';
import type { TemplateDraftOutput } from '@/lib/ai/template-draft';
import { ApiCallError, api } from '@/lib/api/client';

import { HandoverPanel } from './HandoverPanel';

export interface CaseAiPanelsProps {
  caseId: string;
  aiAvailable: boolean;
  handoverFallback: HandoverSummaryOutput;
  handoverJob: AiJobView | null;
  rescheduleFallback: ReschedulePlanOutput;
  rescheduleShifts: RescheduleShift[];
  /** 案の日付として許す範囲（今日〜挙式前日） */
  rescheduleBounds: { min: string; max: string };
  rescheduleJob: AiJobView | null;
  templateFallback: TemplateDraftOutput;
  templateJob: AiJobView | null;
  /** テンプレート管理画面は admin だけが開ける（それ以外は 403 になるためリンクを出さない） */
  canRegisterTemplate: boolean;
}

function useExtJob(
  initial: AiJobView | null,
  caseId: string,
  jobType: string,
  aiAvailable: boolean,
) {
  const { job, track, timedOut, unavailable } = useAiJob(initial, aiAvailable);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function request(input: { text: string; params: Record<string, unknown> }) {
    setError(null);
    setPending(true);
    try {
      const created = await api.post<{ id: string }>('/api/ai/jobs', {
        caseId,
        jobType,
        input,
      });
      track({
        id: created.id,
        status: 'queued',
        output: null,
        reviewed_output: null,
        error_message: null,
      });
    } catch (cause) {
      setError(
        cause instanceof ApiCallError
          ? cause.message
          : '通信に失敗しました。時間をおいてお試しください',
      );
    } finally {
      setPending(false);
    }
  }
  return { job, request, pending, error, timedOut, unavailable };
}

export default function CaseAiPanelsBody(props: CaseAiPanelsProps) {
  const reschedule = useExtJob(
    props.rescheduleJob,
    props.caseId,
    'reschedule_plan',
    props.aiAvailable,
  );
  const template = useExtJob(props.templateJob, props.caseId, 'template_draft', props.aiAvailable);
  const [shiftDays, setShiftDays] = useState(7);
  const router = useRouter();
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const { min, max } = props.rescheduleBounds;
  const proposed = (s: RescheduleShift) => edited[s.id] ?? s.to;
  const allInRange = props.rescheduleShifts.every((s) => proposed(s) >= min && proposed(s) <= max);
  // 案はプランナーが日付を確認・修正して押したときだけ、1件ずつ既存の期限変更APIで反映する
  async function applyShifts() {
    setApplyError(null);
    setApplying(true);
    try {
      for (const s of props.rescheduleShifts)
        await api.patch(`/api/cases/${props.caseId}/tasks/${s.id}`, { dueDate: proposed(s) });
      setEdited({});
      router.refresh();
    } catch (cause) {
      setApplyError(
        cause instanceof ApiCallError
          ? cause.message
          : '通信に失敗しました。時間をおいてお試しください',
      );
      router.refresh();
    } finally {
      setApplying(false);
    }
  }

  const rescheduleOut =
    adoptedOutput('reschedule_plan', reschedule.job) ?? props.rescheduleFallback;
  const templateOut = adoptedOutput('template_draft', template.job) ?? props.templateFallback;

  const showReschedule =
    props.rescheduleShifts.length > 0 || props.aiAvailable || reschedule.job !== null;

  return (
    <div className="mt-3 divide-y divide-border-light">
      {!props.aiAvailable && (
        <div className="pb-3">
          <AiUnavailable
            summary="AIは現在使えません。集計・ルールによる案を表示しています（詳細）"
            fallback="引継ぎサマリーはやることの状態からの集計、日程の変更案とテンプレート案はルールで作った案です。AIへの作り直しの依頼は、AIが使えるようになると出ます。"
          />
        </div>
      )}
      {/* 9-9 引継ぎサマリー */}
      <div className="py-4 first:pt-0">
        <HandoverPanel
          caseId={props.caseId}
          aiAvailable={props.aiAvailable}
          fallback={props.handoverFallback}
          job={props.handoverJob}
        />
      </div>

      {/* 9-8 日程の変更案（リスケジュール案） */}
      {showReschedule && (
        <section className="py-4">
          <AiHeading note="日付の計算はルールで行い、AIは説明文だけを作ります（設計書 7-5）。日付は確認して反映するまで変わりません。">
            AIによる日程の変更案（要確認）
          </AiHeading>
          {reschedule.job && (
            <AiJobState
              status={reschedule.job.status}
              errorMessage={reschedule.job.error_message}
              fallback="ルール計算による案を表示しています。"
              unavailable={reschedule.unavailable}
            />
          )}
          <p className="mt-2 whitespace-pre-wrap text-body text-text-primary">
            {rescheduleOut.explanation}
          </p>
          {props.rescheduleShifts.length > 0 && (
            <div className="table-wrap mt-3">
              <table className="table table-stack">
                <thead>
                  <tr>
                    <th scope="col">やること</th>
                    <th scope="col">現在の期限</th>
                    <th scope="col">案</th>
                  </tr>
                </thead>
                <tbody>
                  {props.rescheduleShifts.map((s) => (
                    <tr key={s.id}>
                      <td className="stack-full">{s.title}</td>
                      <td data-label="現在の期限">{s.from}</td>
                      <td data-label="案" className="stack-end">
                        <input
                          type="date"
                          className="field w-40"
                          aria-label={`${s.title}の新しい期限`}
                          min={min}
                          max={max}
                          value={proposed(s)}
                          onChange={(e) => setEdited({ ...edited, [s.id]: e.target.value })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rescheduleOut.cautions.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-label text-text-muted">
              {rescheduleOut.cautions.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
          {props.rescheduleShifts.length > 0 && (
            <div className="mt-3">
              <button
                type="button"
                className="btn-primary sm:w-56"
                disabled={applying || !allInRange}
                onClick={applyShifts}
              >
                {applying ? '反映中…' : '確認した日付で期限を変更する'}
              </button>
              {!allInRange && (
                <p className="mt-1 text-label text-text-muted">
                  日付は今日から挙式前日までの範囲で指定してください。
                </p>
              )}
              <FieldError message={applyError ?? undefined} />
            </div>
          )}
          <FieldError message={reschedule.error ?? undefined} />
          {/* 日数は AI への依頼にだけ使うので、AI が使えないときは入力欄ごと出さない */}
          {props.aiAvailable && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="text-label text-text-secondary" htmlFor="reschedule-shift">
                後ろ倒し日数（遅延が無いやること向け）
              </label>
              <input
                id="reschedule-shift"
                type="number"
                min={0}
                max={90}
                step={1}
                inputMode="numeric"
                className="field w-24"
                value={shiftDays}
                onChange={(e) => setShiftDays(Number(e.target.value))}
              />
              <button
                type="button"
                className="btn-secondary sm:w-56"
                disabled={reschedule.pending}
                onClick={() =>
                  reschedule.request({
                    text: rescheduleOut.explanation,
                    params: { shifts: props.rescheduleShifts, shiftDays },
                  })
                }
              >
                {reschedule.pending ? '依頼中…' : 'AIに説明文を作ってもらう'}
              </button>
            </div>
          )}
          <p className="mt-2 text-label text-text-muted">
            日付を確認・修正して「期限を変更する」を押すまで、期限は変わりません。
          </p>
        </section>
      )}

      {/* 9-10 テンプレート案 */}
      <section className="pt-4">
        <AiHeading
          note={`この案件のプランに不足しているやることテンプレートの案です。${
            props.canRegisterTemplate
              ? '登録はテンプレート管理画面から行ってください。'
              : '登録は式場管理者がテンプレート管理画面で行います。'
          }`}
        >
          AIによるテンプレート案（要確認）
        </AiHeading>
        {template.job && (
          <AiJobState
            status={template.job.status}
            errorMessage={template.job.error_message}
            fallback="ルールによる案を表示しています。"
            unavailable={template.unavailable}
          />
        )}
        {templateOut.templates.length === 0 ? (
          <p className="mt-2 text-body text-text-muted">
            追加の案はありません（標準的な項目は既に揃っています）。
          </p>
        ) : (
          <div className="table-wrap mt-2">
            <table className="table table-stack">
              <thead>
                <tr>
                  <th scope="col">やることの名前（案）</th>
                  <th scope="col">説明</th>
                  <th scope="col">期限の目安</th>
                  <th scope="col">登録</th>
                </tr>
              </thead>
              <tbody>
                {templateOut.templates.map((t) => (
                  <tr key={t.name}>
                    <td className="stack-full">{t.name}</td>
                    <td className="stack-full">{t.description}</td>
                    <td data-label="期限の目安">挙式{t.due_offset_days}日前</td>
                    <td className="stack-end">
                      {props.canRegisterTemplate ? (
                        <Link className="btn-ghost" href="/templates/new">
                          テンプレート登録へ
                        </Link>
                      ) : (
                        <span className="text-label text-text-muted">管理者に依頼</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <FieldError message={template.error ?? undefined} />
        {props.aiAvailable && (
          <button
            type="button"
            className="btn-secondary mt-3 sm:w-56"
            disabled={template.pending}
            onClick={() =>
              template.request({
                text: templateOut.templates.map((t) => t.name).join('\n'),
                params: { source: 'template_panel' },
              })
            }
          >
            {template.pending ? '依頼中…' : 'AIに案を作り直してもらう'}
          </button>
        )}
      </section>
    </div>
  );
}
