import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_DATA_VERSION, demoResetMessage } from '../../scripts/d1-demo-fixtures.mjs';

const current = { dataVersion: DEMO_DATA_VERSION, admin: 'a@x.test', systemAdmin: 's@x.test' };

test('版が今の模擬データと同じなら作り直しを促さない', () => {
  assert.equal(demoResetMessage(current), null);
});

test('版が違うデータには --reset を案内する', () => {
  assert.match(demoResetMessage({ ...current, dataVersion: DEMO_DATA_VERSION - 1 }), /--reset/);
});

test('版の記録が無い古いデータには --reset を案内する', () => {
  const { dataVersion: _, ...old } = current;
  assert.match(demoResetMessage(old), /--reset/);
});

test('管理者2役割が無いデータには --reset を案内する', () => {
  assert.match(demoResetMessage({ ...current, admin: undefined }), /--reset/);
});
