import { describe, expect, it } from 'vitest';

import { resolveMonitorUrl } from '../../worker/monitor-url';

describe('resolveMonitorUrl', () => {
  it('未設定（本番）なら通知先なし', () => {
    expect(resolveMonitorUrl(undefined)).toBeNull();
    expect(resolveMonitorUrl('')).toBeNull();
  });

  it('ループバックの http だけ許す', () => {
    expect(resolveMonitorUrl('http://127.0.0.1:3197/report')).toBe('http://127.0.0.1:3197/report');
    expect(resolveMonitorUrl('http://localhost:3197/report')).toBe('http://localhost:3197/report');
  });

  it('外部ホスト・https・不正な値は通知先なし', () => {
    expect(resolveMonitorUrl('https://example.com/report')).toBeNull();
    expect(resolveMonitorUrl('http://example.com/report')).toBeNull();
    expect(resolveMonitorUrl('https://localhost/report')).toBeNull();
    expect(resolveMonitorUrl('not a url')).toBeNull();
  });
});
