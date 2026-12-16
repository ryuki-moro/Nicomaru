import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, expectTypeOf, it } from 'vitest';

import type { BatchJobType } from '@/lib/api/internal';
import { BATCH_INTERVAL_SECONDS, capacityLimit, monitoredJobs } from '@/lib/monitoring/config';

const DEFAULT_JOBS = {
  risk_recalculate: 86_400,
  notifications_dispatch: 86_400,
  case_purge: 86_400,
  rate_limit_cleanup: 86_400,
  usage_rollup: 86_400,
  audit_log_purge: 86_400,
  ai_job_reclaim: 600,
};

describe('monitoredJobs（MONITOR_ENABLED_JOBS の読み取り）', () => {
  it('未設定・空文字・空白だけなら既定の処理一覧を監視する', () => {
    expect(monitoredJobs(undefined)).toEqual(DEFAULT_JOBS);
    expect(monitoredJobs('')).toEqual(DEFAULT_JOBS);
    expect(monitoredJobs('   ')).toEqual(DEFAULT_JOBS);
  });

  it('カンマ区切りの前後の空白と空の要素を無視し、処理ごとの間隔を返す', () => {
    expect(monitoredJobs(' usage_rollup , monitoring ,, ')).toEqual({
      usage_rollup: 86_400,
      monitoring: 600,
    });
  });

  it('未対応の処理名が1つでもあればエラーにする（書き間違いで監視が止まるのを防ぐ）', () => {
    expect(() => monitoredJobs('usage_rollup,usage-rollup')).toThrow(
      'MONITOR_ENABLED_JOBS に未対応の処理名が設定されています',
    );
    expect(() => monitoredJobs('toString')).toThrow('未対応の処理名');
  });
});

describe('capacityLimit（容量上限の読み取り）', () => {
  it('未設定・空文字・空白だけは null（容量0や使用率0%として扱わない）', () => {
    expect(capacityLimit(undefined)).toBeNull();
    expect(capacityLimit('')).toBeNull();
    expect(capacityLimit('  ')).toBeNull();
  });

  it('正の整数はバイト数の数値で返す', () => {
    expect(capacityLimit('1')).toBe(1);
    expect(capacityLimit('5368709120')).toBe(5_368_709_120);
  });

  it.each(['abc', '1.5', '-1', '1e9', ' 10', '10GB'])('数字以外（%s）はエラー', (value) => {
    expect(() => capacityLimit(value)).toThrow('容量上限には正の整数を設定してください');
  });

  it('0 と安全な整数の範囲を超える値はエラー', () => {
    expect(() => capacityLimit('0')).toThrow('容量上限には正の整数を設定してください');
    expect(() => capacityLimit('9007199254740993')).toThrow(
      '容量上限には正の整数を設定してください',
    );
  });
});

describe('BATCH_INTERVAL_SECONDS の処理名', () => {
  it('BatchJobType と過不足なく一致する（型チェックで確かめる）', () => {
    expectTypeOf<keyof typeof BATCH_INTERVAL_SECONDS>().toEqualTypeOf<BatchJobType>();
  });

  it('batch_runs.job_type の CHECK 制約の値と過不足なく一致する', () => {
    const sql = readFileSync(
      resolve(__dirname, '../../cloudflare/migrations/0011_batch.sql'),
      'utf8',
    );
    const check = sql.match(/job_type IN \(([^)]*)\)/)?.[1];
    expect(check).toBeDefined();
    const names = [...(check ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(names).toEqual(Object.keys(BATCH_INTERVAL_SECONDS).sort());
  });
});
