import { formatDateTime } from '@/lib/format';

/** 6-12 表6-12 の処理名。batch_runs.job_type と対応する。 */
export const JOB_LABEL: Record<string, string> = {
  risk_recalculate: '遅れの度合いの再計算',
  notifications_dispatch: '通知の送信',
  ai_job_reclaim: '止まったAI処理のやり直し',
  case_purge: '案件終了後の自動削除',
  health_check: 'サーバーの応答確認',
  usage_rollup: '容量・利用状況の集計',
  backup: 'バックアップ',
  rate_limit_cleanup: 'ログイン試行回数の記録の整理',
  audit_log_purge: '監査ログの保持期限処理',
  monitoring: '障害条件の監視',
};
export interface UsageSnapshot {
  measured_on: string;
  measured_at: string;
  database_bytes: number;
  storage_bytes: number | null;
  database_limit_bytes: number | null;
  storage_limit_bytes: number | null;
  file_count: number;
  notification_count: number;
  notification_failure_count: number;
}

export interface SystemAlert {
  alert_key: string;
  source: string;
  affected_count: number;
  last_detected_at: string;
  published_at: string;
  resolved_at: string | null;
}

function bytesLabel(bytes: number): string {
  return `${(bytes / 1024 / 1024).toLocaleString('ja-JP', { maximumFractionDigits: 2 })} MiB`;
}

function Capacity({
  label,
  used,
  limit,
}: {
  label: string;
  used: number | null;
  limit: number | null;
}) {
  const exceeded = used !== null && limit !== null && used > limit * 0.7;
  return (
    <div className="card">
      <p className="font-semibold">{label}</p>
      <p className="mt-1">{used === null ? '使用量を取得できていません' : bytesLabel(used)}</p>
      <p className="text-label text-text-muted">
        {limit === null ? '容量上限が未設定です' : `設定上限 ${bytesLabel(limit)}`}
      </p>
      {used !== null && limit !== null && (
        <p className="mt-1 font-semibold">
          使用率 {((used / limit) * 100).toFixed(1)}%{exceeded ? ' — 70%を超えています' : ''}
        </p>
      )}
    </div>
  );
}

export function UsageSummary({
  snapshot,
  failed,
  checkedAt,
}: {
  snapshot: UsageSnapshot | null;
  failed: boolean;
  checkedAt: number;
}) {
  if (failed)
    return <p role="alert">容量集計を読み込めませんでした。時間をおいて開き直してください。</p>;
  if (!snapshot) return <p>容量はまだ集計されていません。毎日の自動集計が動くと表示されます。</p>;
  const stale = checkedAt - Date.parse(snapshot.measured_at) > 2 * 86_400_000;
  return (
    <div className="mt-3 space-y-2">
      <p className="text-label text-text-muted">
        最終集計: {formatDateTime(snapshot.measured_at)}（日付は日本時間）
      </p>
      {stale && <p role="alert">集計から2日以上経過しています。現在の使用量を判断できません。</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Capacity
          label="データベース"
          used={snapshot.database_bytes}
          limit={snapshot.database_limit_bytes}
        />
        <Capacity
          label="ファイル保存領域"
          used={snapshot.storage_bytes}
          limit={snapshot.storage_limit_bytes}
        />
      </div>
      <p className="text-label text-text-muted">
        提出ファイル {snapshot.file_count} 件 / 当日の通知作成 {snapshot.notification_count} 件 /
        当日の送信失敗 {snapshot.notification_failure_count} 件
      </p>
      <p className="text-label text-text-muted">
        使用率は設定した容量上限との比較です。契約プランの上限変更時は設定を更新してください。
        ファイル保存領域はアップロードされたファイルの合計、データベースは保存データの大きさです。
      </p>
    </div>
  );
}

const SOURCE_LABEL: Record<string, string> = {
  health_check: 'サーバーの応答確認',
  ai_jobs: 'AIの処理',
  notification_logs: '通知の送信',
  usage_snapshot: '容量の集計',
  database: 'データベース',
  storage: 'ファイル保存領域',
  auth: 'ログイン',
};
const sourceLabel = (source: string) => JOB_LABEL[source] ?? SOURCE_LABEL[source] ?? source;

function alertLabel(key: string): string {
  if (key.startsWith('batch_failed:')) return '自動処理が失敗しました';
  if (key.startsWith('batch_missing:')) return '自動処理が予定の2倍以上の時間、動いていません';
  const labels: Record<string, string> = {
    health_failed: 'サーバーの応答確認が続けて失敗しました',
    ai_failed: 'AIの処理に失敗したものがあります',
    ai_stalled: 'AIの処理が30分を超えて止まっています',
    notification_failures: '当日の通知送信失敗が5件以上あります',
    capacity_database: 'データベース使用量が設定上限の70%を超えています',
    capacity_storage: 'ファイル保存領域の使用量が設定上限の70%を超えています',
    capacity_unavailable: '容量集計の未取得・期限切れ・上限未設定を確認してください',
    auth_failures: '同一アカウントへの認証失敗が1時間に10回以上発生しました',
  };
  return labels[key] ?? '確認が必要な項目があります';
}

/** 確認事項ごとの次の行動。処理名と時刻は alert から補う。 */
function alertAction(alert: SystemAlert): string {
  const key = alert.alert_key;
  if (key.startsWith('batch_failed:'))
    return `「${sourceLabel(alert.source)}」と時刻（${formatDateTime(alert.last_detected_at)}）を開発担当へ連絡してください。`;
  if (key.startsWith('batch_missing:'))
    return `「${sourceLabel(alert.source)}」が動いていないことを開発担当へ連絡してください。`;
  const actions: Record<string, string> = {
    health_failed: 'サーバーが止まっている可能性があります。開発担当へすぐ連絡してください。',
    ai_failed: 'AI処理の失敗が続くときは、開発担当へ連絡してください。',
    ai_stalled: 'AIを動かす機器が止まっている可能性があります。開発担当へ連絡してください。',
    notification_failures:
      '通知の送信先やメール設定を確認し、直らなければ開発担当へ連絡してください。',
    capacity_database: '容量の上限を見直すか、契約プランの変更を相談してください。',
    capacity_storage: '容量の上限を見直すか、契約プランの変更を相談してください。',
    capacity_unavailable:
      '容量の上限が未設定なら設定し、設定済みなら集計の実行結果を確認して開発担当へ連絡してください。',
    auth_failures:
      '不正ログインの疑いがあります。該当の利用者に連絡し、パスワードの再設定を勧めてください。',
  };
  return actions[key] ?? '内容を開発担当へ連絡してください。';
}

export function MonitoringSummary({ alerts, failed }: { alerts: SystemAlert[]; failed: boolean }) {
  return (
    <section>
      <h2 className="section-head">システムの確認事項</h2>
      <p className="mt-1 text-label text-text-muted">
        システムが自動で見つけた問題です。同じ問題が続く間は1時間ごとにまとめ、直ると「解消済み」になります。
      </p>
      <details className="mt-1 text-label text-text-muted">
        <summary className="min-h-11 cursor-pointer py-3">技術担当の方へ</summary>
        この通知は画面内だけで、外部のメール・LINEには送りません。サーバー自体に接続できない障害は
        GitHub Actions の Keepalive で確認してください。
      </details>
      {failed ? (
        <p className="mt-2" role="alert">
          監視結果を読み込めませんでした。
        </p>
      ) : alerts.length === 0 ? (
        <p className="mt-2">
          確認が必要な問題はありません。下の「自動処理の実行結果」で、監視が動いていることも確認できます。
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {alerts.map((alert) => (
            <li key={alert.alert_key} className="card">
              <p className="font-semibold">
                {alert.resolved_at ? '解消済み' : '要確認'}: {alertLabel(alert.alert_key)}
              </p>
              <p className="mt-1 text-label text-text-muted">
                対象: {sourceLabel(alert.source)} / 最終検知:{' '}
                {formatDateTime(alert.last_detected_at)}
                {alert.resolved_at && ` / 解消: ${formatDateTime(alert.resolved_at)}`}
              </p>
              {!alert.resolved_at && (
                <p className="mt-1 text-label">次の行動: {alertAction(alert)}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
