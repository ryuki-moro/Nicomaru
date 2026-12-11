import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MonitoringSummary, type SystemAlert } from '@/app/(staff)/system/MonitoringSummary';

const alert = (alert_key: string, source: string, resolved_at: string | null = null) =>
  ({
    alert_key,
    source,
    affected_count: 1,
    last_detected_at: '2026-12-11T01:00:00.000Z',
    published_at: '2026-12-11T01:00:00.000Z',
    resolved_at,
  }) satisfies SystemAlert;

const html = (alerts: SystemAlert[]) =>
  renderToStaticMarkup(MonitoringSummary({ alerts, failed: false }));

describe('MonitoringSummary', () => {
  it('種別ごとに次の行動を出し、対象は人に分かる名前で示す', () => {
    const out = html([
      alert('batch_failed:notifications_dispatch', 'notifications_dispatch'),
      alert('capacity_database', 'database'),
    ]);
    expect(out).toContain('対象: 通知の送信');
    expect(out).toContain('「通知の送信」と時刻');
    expect(out).toContain('開発担当へ連絡');
    expect(out).toContain('対象: データベース');
    expect(out).toContain('契約プランの変更を相談');
    expect(out).not.toContain('notifications_dispatch /');
  });

  it('解消済みには次の行動を出さない', () => {
    expect(html([alert('capacity_storage', 'storage', '2026-12-11T02:00:00.000Z')])).not.toContain(
      '次の行動',
    );
  });
});
