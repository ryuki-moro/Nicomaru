/**
 * D03 準備シートのD1版（Wave2）。
 *
 * src/lib/d1/sheet.ts（meeting_sheets 0014＋D1 AI基盤）で行う。
 * 直近の連絡・フォロー記録は src/lib/d1/follow.ts（0022_follow）から新しい順に出す。
 */
import { redirect } from 'next/navigation';

import { Breadcrumbs, DASHBOARD_CRUMB } from '@/components/layout/Breadcrumbs';
import { adoptedOutput } from '@/lib/ai/assist';
import { ReloadButton } from '@/components/ui/ReloadButton';
import {
  FOLLOW_METHOD_LABEL,
  INCOMPLETE_TASK_STATUSES,
  TASK_STATUS_LABEL,
  UNSUBMITTED_TASK_STATUSES,
} from '@/lib/constants';
import { listCommunications, listFollowLogs } from '@/lib/d1/follow';
import { localDB } from '@/lib/d1/runtime';
import { sheetData, sheetDraftState } from '@/lib/d1/sheet';
import { ApiError } from '@/lib/errors';
import {
  formatCoupleNames,
  formatDate,
  formatDateJp,
  formatDateTime,
  todayInJst,
} from '@/lib/format';
import { weddingDaysLabel } from '@/lib/case-display';
import { daysBetween } from '@/lib/services/schedule';
import { PrintButton } from './PrintButton';
import { recordSheetAction, requestSheetDraftAction } from './actions';
import { SheetActionForm } from './SheetActionForm';
import { SheetDraftPanel } from './SheetDraftPanel';

export const dynamic = 'force-dynamic';

/** 印刷1枚に収まるよう、旧実装（Supabase版）と同じ件数で打ち切る。 */
const SHEET_COMMUNICATION_LIMIT = 15;
const SHEET_FOLLOW_LIMIT = 10;

interface CommunicationRow {
  id: string;
  summary: string;
  created_at: string;
}

export async function MeetingSheetPageD1({
  caseId,
  user,
}: {
  caseId: string;
  user: { id: string; role: string };
}) {
  const db = await localDB();
  const actor = user as Parameters<typeof sheetData>[1];
  let data: Awaited<ReturnType<typeof sheetData>>;
  try {
    data = await sheetData(db, actor, caseId);
  } catch (error) {
    // 見つからない・権限外だけ404へ。読み込みの失敗を404に偽装しない。
    if (error instanceof ApiError && error.code === 'NOT_FOUND') redirect('/error?code=404');
    console.error('[sheet] 準備シートを読み込めませんでした', error);
    return (
      <div role="alert" className="banner-error">
        <span>情報を読み込めませんでした。時間をおいて開き直してください。</span>
        <ReloadButton />
      </div>
    );
  }
  const { target, lastSheet } = data!;
  const today = todayInJst();
  const { status: aiStatus, job: draftJob } = await sheetDraftState(db, actor, caseId);
  const sheetDraft = draftJob?.status === 'confirmed' ? adoptedOutput('draft', draftJob) : null;
  // 履歴が読めなくてもシート本体（宿題の状況）は出す。ただし「記録なし」とは区別して示す。
  const [communications, followLogs] = await Promise.all([
    listCommunications(db, actor, caseId, 0, SHEET_COMMUNICATION_LIMIT)
      .then((rows) => rows as unknown as CommunicationRow[])
      .catch((error: unknown) => {
        console.error('[sheet] 連絡履歴を読めませんでした', error);
        return null;
      }),
    listFollowLogs(db, actor, caseId, 0, SHEET_FOLLOW_LIMIT)
      .then((page) => page.items)
      .catch((error: unknown) => {
        console.error('[sheet] フォロー記録を読めませんでした', error);
        return null;
      }),
  ]);

  const coupleName = formatCoupleNames(
    target.couple_profiles.map((p) => ({ partnerRole: p.partner_role, fullName: p.full_name })),
  );
  const taskRows = target.case_tasks;
  const done = taskRows.filter((t) => !INCOMPLETE_TASK_STATUSES.includes(t.status));
  // 新郎新婦に渡す紙なので、これから出すもの（未着手・不備あり）だけを並べる。提出済み・確認済みは載せない
  const pending = taskRows.filter((t) => UNSUBMITTED_TASK_STATUSES.includes(t.status));
  // 提出済みで確認を待っているもの。提出は済んでいるので、「これからご提出」とは別の見出しで載せる
  const reviewing = taskRows.filter((t) => t.status === 'submitted');
  const sheetTitle = `${coupleName || target.case_code} 様 打ち合わせ前準備シート`;
  // 記録が無いセクションは見出しを立てず、1行にまとめる（#349）。読めなかったときは別扱い。
  const emptyHistories = [
    communications?.length === 0 ? '直近の連絡' : null,
    followLogs?.length === 0 ? 'フォロー記録' : null,
  ].filter((label): label is string => label !== null);
  return (
    <div className="space-y-4">
      <div className="no-print space-y-4">
        <Breadcrumbs
          items={[
            DASHBOARD_CRUMB,
            { label: '案件一覧', href: '/cases' },
            { label: target.case_code, href: `/cases/${caseId}` },
            { label: '打ち合わせ前準備シート' },
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="page-title">{sheetTitle}</h1>
          <div className="flex flex-wrap gap-3">
            <SheetActionForm
              action={recordSheetAction}
              caseId={caseId}
              label="この内容を記録する"
            />
            <PrintButton />
          </div>
        </div>
        {lastSheet && (
          <p className="text-label text-text-muted">
            前回の記録: {formatDateTime(lastSheet.generated_at)}
          </p>
        )}
        <SheetDraftPanel
          key={draftJob?.id ?? 'none'}
          initialJob={draftJob}
          aiAvailable={aiStatus.available}
          lastSeenAt={aiStatus.lastSeenAt}
          requestSlot={
            <SheetActionForm
              action={requestSheetDraftAction}
              caseId={caseId}
              label="AIに要点の下書きを頼む"
            />
          }
        />
      </div>

      <article className="sheet space-y-5">
        <header className="border-b border-border-light pb-3">
          {/* 画面では上の h1 が同じ見出しを出すので、紙にだけ出す（#349） */}
          <h2 className="hidden text-title font-bold text-text-primary print:block">
            {sheetTitle}
          </h2>
          <dl className="grid print:mt-2 grid-cols-2 gap-1 text-body sm:grid-cols-4">
            <Item label="案件番号" value={target.case_code} />
            <Item
              label="挙式日"
              value={`${formatDateJp(target.wedding_date.slice(0, 10))}（${weddingDaysLabel(daysBetween(target.wedding_date.slice(0, 10), today))}）`}
            />
            <Item label="プラン" value={target.plan_types?.name ?? '未設定'} />
            <Item label="担当" value={target.user_profiles?.display_name ?? '—'} />
            <Item label="会場" value={target.hall_name ?? '未設定'} />
            <Item
              label="人数"
              value={target.guest_count == null ? '未設定' : `${target.guest_count}名`}
            />
            <Item label="作成日" value={formatDate(today)} />
          </dl>
        </header>

        <section>
          <h3 className="section-head">やることの進み具合</h3>
          <p className="mt-1 text-body text-text-secondary">
            {taskRows.length === 0
              ? 'やることはまだ割り当てられていません。'
              : `${taskRows.length}件中 ${done.length}件が完了しています。`}
          </p>
          {pending.length > 0 && (
            <>
              <h4 className="mt-3 text-body font-bold text-text-primary">
                これからご提出いただくもの（{pending.length}件）
              </h4>
              <div className="mt-1 overflow-x-auto print:overflow-visible">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">やること</th>
                      <th scope="col">期限</th>
                      <th scope="col">状態</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pending.map((task) => (
                      <tr key={task.id}>
                        <td>{task.title}</td>
                        <td>{formatDate(task.due_date.slice(0, 10))}</td>
                        <td>{TASK_STATUS_LABEL[task.status]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {reviewing.length > 0 && (
            <>
              <h4 className="mt-3 text-body font-bold text-text-primary">
                提出済みで確認待ちのもの（{reviewing.length}件）
              </h4>
              <div className="mt-1 overflow-x-auto print:overflow-visible">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">やること</th>
                      <th scope="col">期限</th>
                      <th scope="col">状態</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reviewing.map((task) => (
                      <tr key={task.id}>
                        <td>{task.title}</td>
                        <td>{formatDate(task.due_date.slice(0, 10))}</td>
                        <td>{TASK_STATUS_LABEL[task.status]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {done.length > 0 && (
            <p className="mt-2 text-label text-text-muted">
              完了: {done.map((t) => t.title).join('、')}
            </p>
          )}
        </section>

        {communications?.length !== 0 && (
          <section>
            <h3 className="section-head">直近の連絡</h3>
            {communications === null ? (
              <p role="alert" className="mt-1 text-body text-text-muted">
                連絡履歴を読み込めませんでした。開き直してください。
              </p>
            ) : (
              <ul className="mt-1 space-y-1">
                {communications.map((row) => (
                  <li key={row.id} className="text-body text-text-secondary">
                    {formatDateTime(row.created_at)} ／ {row.summary}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {followLogs?.length !== 0 && (
          <section>
            <h3 className="section-head">フォロー記録</h3>
            {followLogs === null ? (
              <p role="alert" className="mt-1 text-body text-text-muted">
                フォロー記録を読み込めませんでした。開き直してください。
              </p>
            ) : (
              <ul className="mt-1 space-y-1">
                {followLogs.map((row) => (
                  <li key={row.id} className="text-body text-text-secondary">
                    {formatDateTime(row.followed_at)} ／ {FOLLOW_METHOD_LABEL[row.method]}
                    {row.note ? ` ／ ${row.note}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {emptyHistories.length > 0 && (
          <p className="text-body text-text-muted">
            <span className="font-bold text-text-primary">{emptyHistories.join('・')}</span>
            ：まだありません。
          </p>
        )}

        {sheetDraft && (
          <section>
            <h3 className="section-head">要点（AIによる下書き・確認済み）</h3>
            <p className="mt-1 whitespace-pre-wrap text-body text-text-secondary">
              {sheetDraft.text}
            </p>
          </section>
        )}

        <section>
          <h3 className="section-head">打ち合わせメモ</h3>
          <div className="mt-1 h-32 rounded-card border border-border-light" />
        </section>
      </article>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-caption text-text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
