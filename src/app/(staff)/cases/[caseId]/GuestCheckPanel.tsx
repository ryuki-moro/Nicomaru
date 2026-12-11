/**
 * 案件詳細「ゲストの出欠」の一次チェック（9-4 をゲスト回答にかける）と、新郎新婦への連絡。
 *
 * 流れ（AIデモ第2幕）:
 *   ①ルールの指摘（ふりがな・送付先の未回答、同じお名前の重複）は画面を開くたびに出る。
 *   ②「AIに表記ゆれ・敬称を見てもらう」で、氏名の「様」や住所の書き分けの疑いを挙げてもらう。
 *   ③指摘を材料に「AIに連絡文の下書きを頼む」→ プランナーが直して「チャットで送る」。
 *     該当のゲストをチャットに添付する（新郎新婦はそこからゲストの一覧を開いて直せる）。
 *
 * 7-1「出力は必ずプランナーの確認を経て利用する」に従い、AIの指摘・下書きは採用するまで使わず、
 * 送信はプランナーが文面を確かめてから押す。自動では送らない。
 */
'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  AiHeading,
  AiJobState,
  AiOutcomeTombstone,
  AiTimeoutNotice,
  AiUnavailable,
} from '@/components/ai/AiNotice';
import { useAiJob, type AiJobView } from '@/components/ai/useAiJob';
import { FieldError } from '@/components/ui/ErrorSummary';
import { adoptedOutput } from '@/lib/ai/assist';
import type { DefectFinding } from '@/lib/ai/defectCheck';
import { describeGuestFinding, type GuestCheckRow } from '@/lib/ai/guestCheck';
import { DEFECT_TYPE_LABEL } from '@/lib/ai/schemas';
import { ApiCallError, api } from '@/lib/api/client';
import { INPUT_LIMITS } from '@/lib/constants';

interface Props {
  caseId: string;
  rows: GuestCheckRow[];
  ruleFindings: DefectFinding[];
  initialJob: AiJobView | null;
  aiAvailable: boolean;
  lastSeenAt: string | null;
  readOnly: boolean;
}

const errorText = (cause: unknown) =>
  cause instanceof ApiCallError ? cause.message : '通信に失敗しました。時間をおいてお試しください';

/** チャットに添付できるのは3件まで（chatMessageSchema）。指摘の多い順ではなく、出てきた順に選ぶ */
const MAX_REFS = 3;

function FindingRow({
  text,
  finding,
  source,
}: {
  text: string;
  finding: DefectFinding;
  source: string;
}) {
  return (
    <li className="border-b border-border-light py-2 last:border-b-0">
      <p className="flex flex-wrap items-center gap-2 text-label text-text-muted">
        <span className="badge-neutral">{DEFECT_TYPE_LABEL[finding.type]}</span>
        <span>{source}</span>
        {finding.confidence < 1 && <span>確からしさ {Math.round(finding.confidence * 100)}%</span>}
      </p>
      <p className="mt-1 text-body text-text-primary">{text}</p>
    </li>
  );
}

export function GuestCheckPanel({
  caseId,
  rows,
  ruleFindings,
  initialJob,
  aiAvailable,
  lastSeenAt,
  readOnly,
}: Props) {
  const router = useRouter();
  const check = useAiJob(initialJob);
  const draft = useAiJob(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // AIの指摘が出たら描画し直す（ジョブごとに一度だけ）
  const jobId = check.job?.id;
  const status = check.job?.status;
  const refreshedFor = useRef(initialJob?.status === 'done' ? initialJob.id : null);
  useEffect(() => {
    if (status !== 'done' || !jobId || refreshedFor.current === jobId) return;
    refreshedFor.current = jobId;
    router.refresh();
  }, [jobId, status, router]);

  const llmFindings = adoptedOutput('defect_check', check.job)?.findings ?? [];
  const showLlm = check.job?.status === 'done' || check.job?.status === 'confirmed';
  // 下書きの材料と添付は、採用したAIの指摘とルールの指摘
  const adoptedLlm = check.job?.status === 'confirmed' ? llmFindings : [];
  const allFindings = [...ruleFindings, ...adoptedLlm];
  const notes = allFindings.map((finding) => describeGuestFinding(finding, rows));
  const refGuestIds = [
    ...new Set(
      allFindings
        .map((finding) => rows.find((row) => row.row === finding.row)?.guestId)
        .filter((id): id is string => Boolean(id)),
    ),
  ].slice(0, MAX_REFS);

  async function run(action: () => Promise<void>) {
    setError(null);
    setPending(true);
    try {
      await action();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(false);
    }
  }

  const requestCheck = () =>
    run(async () => {
      const result = await api.post<{ jobId: string }>(`/api/cases/${caseId}/guest-check`);
      check.track({
        id: result.jobId,
        status: 'queued',
        output: null,
        reviewed_output: null,
        error_message: null,
      });
    });

  const reviewCheck = (decision: 'confirmed' | 'discarded') =>
    run(async () => {
      if (!check.job) return;
      await api.patch(`/api/ai/jobs/${check.job.id}`, { decision });
      check.setJob({ ...check.job, status: decision });
    });

  const requestDraft = () =>
    run(async () => {
      const lines = notes.slice(0, 20).map((note) => `- ${note}`);
      if (notes.length > 20) lines.push(`- ほか${notes.length - 20}件`);
      const created = await api.post<{ id: string }>('/api/ai/jobs', {
        caseId,
        jobType: 'draft',
        relatedTaskId: null,
        input: {
          text: [
            'やること: ゲストの出欠回答の確認',
            '状況: ゲストの皆さまの回答に、席次表や宛名に載せる前に直していただきたい点があります。ゲストの一覧の「編集」から直せます',
            `直していただきたい箇所:\n${lines.join('\n')}`,
          ].join('\n'),
          params: { purpose: 'guest_check_message' },
        },
      });
      draft.track({
        id: created.id,
        status: 'queued',
        output: null,
        reviewed_output: null,
        error_message: null,
      });
    });

  const adoptDraft = () =>
    run(async () => {
      const output = adoptedOutput('draft', draft.job);
      if (!draft.job || !output) return;
      // 採用の記録を残してから文面を入れる（7-3）。記録に失敗しても文面は渡す
      await api
        .patch(`/api/ai/jobs/${draft.job.id}`, { decision: 'confirmed' })
        .catch(() => undefined);
      draft.setJob({ ...draft.job, status: 'confirmed' });
      setMessage(output.text.slice(0, INPUT_LIMITS.textArea));
    });

  const discardDraft = () =>
    run(async () => {
      if (!draft.job) return;
      await api
        .patch(`/api/ai/jobs/${draft.job.id}`, { decision: 'discarded' })
        .catch(() => undefined);
      draft.setJob({ ...draft.job, status: 'discarded' });
    });

  const send = () =>
    run(async () => {
      if (!message?.trim()) return;
      await api.post(`/api/cases/${caseId}/messages`, {
        body: message.trim(),
        refs: refGuestIds.map((id) => ({ type: 'guest', id })),
      });
      setSent(true);
      setMessage(null);
      router.refresh();
    });

  const draftOutput = adoptedOutput('draft', draft.job);

  return (
    <section className="card">
      <AiHeading note="機械的な確認の結果です。直してもらうかどうかの判断と、新郎新婦へのご連絡はプランナーが行ってください。">
        回答の一次チェック（要確認）
      </AiHeading>

      <p className="mb-3 text-body font-medium text-text-primary" role="status">
        {`ルールによる指摘 ${ruleFindings.length}件` +
          (showLlm ? `・AIによる指摘 ${llmFindings.length}件` : '')}
      </p>

      {/* ①ルール。LLM の状態に関係なく必ず出る（7-2） */}
      <div>
        <p className="text-label text-text-muted">ふりがな・送付先の未回答と、同じお名前の重複</p>
        {ruleFindings.length === 0 ? (
          <p className="mt-1 text-body text-text-primary">気になるところはありませんでした。</p>
        ) : (
          <ul className="mt-1">
            {ruleFindings.map((finding, i) => (
              <FindingRow
                key={`rule-${i}`}
                finding={finding}
                text={describeGuestFinding(finding, rows)}
                source="ルールによる確認"
              />
            ))}
          </ul>
        )}
      </div>

      {/* ②ローカルLLM。表記ゆれ・敬称の「疑い」だけ（7-2） */}
      <div className="mt-4 border-t border-border-light pt-3">
        <p className="text-label text-text-muted">お名前の敬称・住所の書き分けの確認（AI）</p>
        {!aiAvailable && !showLlm && (
          <div className="mt-1">
            <AiUnavailable
              lastSeenAt={lastSeenAt}
              fallback="敬称・表記ゆれは目視でご確認ください。上の確認結果はそのままご利用いただけます。"
            />
          </div>
        )}
        {check.job && (
          <div className="mt-1">
            <AiJobState
              status={check.job.status}
              errorMessage={check.job.error_message}
              fallback="敬称・表記ゆれは目視でご確認ください。"
              onRetry={check.job.status === 'failed' && aiAvailable ? requestCheck : undefined}
            />
          </div>
        )}
        {check.timedOut &&
          (check.job?.status === 'queued' || check.job?.status === 'processing') && (
            <AiTimeoutNotice />
          )}
        {showLlm &&
          (llmFindings.length === 0 ? (
            <p className="mt-1 text-body text-text-primary">
              敬称・表記ゆれの疑いは挙がりませんでした。
            </p>
          ) : (
            <ul className="mt-1">
              {llmFindings.map((finding, i) => (
                <FindingRow
                  key={`llm-${i}`}
                  finding={finding}
                  text={describeGuestFinding(finding, rows)}
                  source="AIによる指摘"
                />
              ))}
            </ul>
          ))}
        {!readOnly && (
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            {aiAvailable &&
              rows.length > 0 &&
              (!check.job || ['failed', 'confirmed', 'discarded'].includes(check.job.status)) && (
                <button
                  type="button"
                  className="btn-secondary sm:w-64"
                  disabled={pending}
                  onClick={requestCheck}
                >
                  {pending ? '依頼中…' : 'AIに表記ゆれ・敬称を見てもらう'}
                </button>
              )}
            {check.job?.status === 'done' && (
              <>
                <button
                  type="button"
                  className="btn-primary sm:w-48"
                  disabled={pending}
                  onClick={() => reviewCheck('confirmed')}
                >
                  このチェックを採用する
                </button>
                <button
                  type="button"
                  className="btn-ghost sm:w-32"
                  disabled={pending}
                  onClick={() => reviewCheck('discarded')}
                >
                  破棄する
                </button>
              </>
            )}
          </div>
        )}
        {check.job?.status === 'confirmed' && <AiOutcomeTombstone status="confirmed" />}
      </div>

      {/* ③新郎新婦への連絡。指摘があるときだけ */}
      {!readOnly && allFindings.length > 0 && (
        <div className="mt-4 border-t border-border-light pt-3">
          <p className="text-label text-text-muted">新郎新婦へのご連絡</p>
          {aiAvailable && message === null && (
            <>
              {draft.job && (
                <div className="mt-1">
                  <AiJobState
                    status={draft.job.status}
                    errorMessage={draft.job.error_message}
                    fallback="文面は手入力でも送れます。"
                    onRetry={draft.job.status === 'failed' ? requestDraft : undefined}
                  />
                </div>
              )}
              {draft.timedOut &&
                (draft.job?.status === 'queued' || draft.job?.status === 'processing') && (
                  <AiTimeoutNotice />
                )}
              {draftOutput && draft.job?.status === 'done' && (
                <p className="mt-1 whitespace-pre-wrap rounded-field border border-border-light bg-surface px-3 py-2 text-body text-text-primary">
                  {draftOutput.text}
                </p>
              )}
            </>
          )}

          {message !== null && (
            <div className="mt-1">
              <label className="field-label" htmlFor="guest-check-message">
                チャットで送る文面（送る前に確認・修正してください）
              </label>
              <textarea
                id="guest-check-message"
                className="field min-h-40"
                maxLength={INPUT_LIMITS.textArea}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              {refGuestIds.length > 0 && (
                <p className="mt-1 text-label text-text-muted">
                  {`指摘のあったゲスト${refGuestIds.length}名をチャットに添付します（最大${MAX_REFS}名）。`}
                </p>
              )}
            </div>
          )}

          {sent && (
            <p role="status" className="mt-2 text-body text-success-text">
              チャットで新郎新婦へ送りました。
            </p>
          )}

          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            {message === null &&
              aiAvailable &&
              (!draft.job || ['failed', 'discarded', 'confirmed'].includes(draft.job.status)) && (
                <button
                  type="button"
                  className="btn-secondary sm:w-56"
                  disabled={pending}
                  onClick={requestDraft}
                >
                  {pending ? '依頼中…' : 'AIに連絡文の下書きを頼む'}
                </button>
              )}
            {message === null && draft.job?.status === 'done' && draftOutput && (
              <>
                <button
                  type="button"
                  className="btn-primary sm:w-48"
                  disabled={pending}
                  onClick={adoptDraft}
                >
                  下書きを採用する
                </button>
                <button
                  type="button"
                  className="btn-ghost sm:w-32"
                  disabled={pending}
                  onClick={discardDraft}
                >
                  破棄する
                </button>
              </>
            )}
            {message === null && (
              <button
                type="button"
                className="btn-ghost sm:w-40"
                disabled={pending}
                onClick={() => {
                  setSent(false);
                  setMessage(notes.map((note) => `・${note}`).join('\n'));
                }}
              >
                自分で書く
              </button>
            )}
            {message !== null && (
              <>
                <button
                  type="button"
                  className="btn-primary sm:w-48"
                  disabled={pending || !message.trim()}
                  onClick={send}
                >
                  {pending ? '送信中…' : 'チャットで送る'}
                </button>
                <button
                  type="button"
                  className="btn-ghost sm:w-32"
                  disabled={pending}
                  onClick={() => setMessage(null)}
                >
                  やめる
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <FieldError message={error ?? undefined} />
    </section>
  );
}
