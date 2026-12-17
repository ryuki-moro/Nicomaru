/**
 * 担当引継ぎサマリー（9-9）の依頼・確認・保存。K02 の AI補助と K04 案件変更で共通に使う。
 *
 * 依頼は専用API（入力はサーバー側で組み立てる）。AIの下書きは、前任・後任が
 * 文面を直してから「確認して保存する」を押して初めて採用済み（reviewed_output）になる（7-1）。
 * AIが使えないときは、やることの集計から作ったサマリーだけを表示する。
 */
'use client';

import { useState } from 'react';

import {
  AiHeading,
  AiJobState,
  AiOutcomeTombstone,
  AiTimeoutNotice,
} from '@/components/ai/AiNotice';
import { useAiJob, type AiJobView } from '@/components/ai/useAiJob';
import { FieldError } from '@/components/ui/ErrorSummary';
import { adoptedOutput } from '@/lib/ai/assist';
import type { HandoverSummaryOutput } from '@/lib/ai/handover';
import { ApiCallError, api } from '@/lib/api/client';

interface Props {
  caseId: string;
  aiAvailable: boolean;
  fallback: HandoverSummaryOutput;
  job: AiJobView | null;
}

const lines = (value: string) =>
  value
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

function Items({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <>
      <p className="mt-3 text-label font-bold text-text-secondary">{title}</p>
      <ul className="list-disc pl-5 text-body text-text-primary">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </>
  );
}

export function HandoverPanel({ caseId, aiAvailable, fallback, job: initialJob }: Props) {
  const { job, track, setJob, timedOut, unavailable } = useAiJob(initialJob, aiAvailable);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = job?.status === 'done' ? adoptedOutput('handover_summary', job) : null;
  const [edit, setEdit] = useState<{
    id: string;
    summary: string;
    decisions: string;
    cautions: string;
  } | null>(null);
  const form =
    draft && job
      ? edit?.id === job.id
        ? edit
        : {
            id: job.id,
            summary: draft.summary,
            decisions: draft.decisions.join('\n'),
            cautions: draft.cautions.join('\n'),
          }
      : null;

  async function run(action: () => Promise<void>) {
    setError(null);
    setPending(true);
    try {
      await action();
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

  const request = () =>
    run(async () => {
      const created = await api.post<{ id: string }>(`/api/cases/${caseId}/handover`, {});
      track({
        id: created.id,
        status: 'queued',
        output: null,
        reviewed_output: null,
        error_message: null,
      });
    });

  const review = (decision: 'confirmed' | 'discarded') =>
    run(async () => {
      if (!job || !form) return;
      const output = {
        summary: form.summary.trim(),
        decisions: lines(form.decisions),
        cautions: lines(form.cautions),
      };
      await api.patch(
        `/api/ai/jobs/${job.id}`,
        decision === 'confirmed' ? { decision, output } : { decision },
      );
      setJob({
        ...job,
        status: decision,
        reviewed_output: decision === 'confirmed' ? output : null,
      });
    });

  const shown =
    job?.status === 'confirmed'
      ? (adoptedOutput('handover_summary', job) ?? fallback)
      : job?.status === 'done'
        ? null
        : fallback;
  const busy = job?.status === 'queued' || job?.status === 'processing';

  return (
    <section>
      <AiHeading note="案件の状態・フォロー記録・打ち合わせ記録をAIが要約した下書きです。前任・後任が内容を確認し、直してから保存してください。氏名・連絡先はAIに渡しません。">
        AIによる引継ぎサマリー（要確認）
      </AiHeading>
      {job && (
        <AiJobState
          status={job.status}
          errorMessage={job.error_message}
          fallback="集計による要約を表示しています。"
          unavailable={unavailable}
        />
      )}
      {timedOut && busy && <AiTimeoutNotice />}

      {form && (
        <div className="mt-2 space-y-3">
          <div>
            <label htmlFor="handover-summary" className="field-label">
              要約
            </label>
            <textarea
              id="handover-summary"
              className="field min-h-24"
              value={form.summary}
              onChange={(e) => setEdit({ ...form, summary: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="handover-decisions" className="field-label">
              確定済み・決定事項（1行に1件）
            </label>
            <textarea
              id="handover-decisions"
              className="field min-h-20"
              value={form.decisions}
              onChange={(e) => setEdit({ ...form, decisions: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="handover-cautions" className="field-label">
              注意点（1行に1件）
            </label>
            <textarea
              id="handover-cautions"
              className="field min-h-20"
              value={form.cautions}
              onChange={(e) => setEdit({ ...form, cautions: e.target.value })}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="btn-primary w-auto px-5"
              disabled={pending || form.summary.trim() === ''}
              onClick={() => review('confirmed')}
            >
              確認して保存する
            </button>
            <button
              type="button"
              className="btn-ghost w-auto px-5"
              disabled={pending}
              onClick={() => review('discarded')}
            >
              破棄する
            </button>
          </div>
        </div>
      )}

      {shown && (
        <>
          {job?.status === 'confirmed' && <AiOutcomeTombstone status="confirmed" />}
          <p className="mt-2 whitespace-pre-wrap text-body text-text-primary">{shown.summary}</p>
          <Items title="確定済み・決定事項" items={shown.decisions} />
          <Items title="注意点" items={shown.cautions} />
        </>
      )}

      <FieldError message={error ?? undefined} />
      {aiAvailable && !busy && !form && (
        <button
          type="button"
          className="btn-secondary mt-3 sm:w-56"
          disabled={pending}
          onClick={request}
        >
          {pending ? '依頼中…' : 'AIにサマリーを作ってもらう'}
        </button>
      )}
    </section>
  );
}
