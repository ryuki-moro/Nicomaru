import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { ids, seedAppFixtures } from '../../scripts/d1-fixtures.mjs';
import { encryptPii } from '../../src/lib/crypto.ts';
import {
  AI_JOB_STALE_MS,
  aiAssistStatus,
  checkStoredCsv,
  enqueueJob,
  enqueueTaskJob,
  jobRow,
  latestJobForTask,
  reviewJob,
  workerClaim,
  workerComplete,
} from '../../src/lib/d1/ai.ts';
import { runAiJobs } from '../../src/lib/d1/aiRunner.ts';

let platform, db;
const planner = { id: ids.plannerA },
  otherVenue = { id: ids.plannerB },
  couple = { id: ids.coupleA };
const task = 'task-caseA';
before(async () => {
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  db = platform.env.DB;
  for (const file of [
    '0001_auth.sql',
    '0002_cases.sql',
    '0003_onboarding.sql',
    '0004_tasks.sql',
    '0022_follow.sql',
    '0010_ai.sql',
  ]) {
    const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
    await db.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  await seedAppFixtures(db, encryptPii);
});
after(async () => platform?.dispose());

test('Workers AI の束縛が無い環境では利用不可。返すのは可否だけ', async () => {
  assert.deepEqual(await aiAssistStatus(db), { available: false });
});

test('投入→取得→完了→採用。入力は暗号化し、他式場からは見えない', async () => {
  const id = await enqueueTaskJob(db, couple, task, 'classification', {
    text: '最初の文面',
    params: {},
  });
  // 取得前なら積み増さず、入力を最新の提出に差し替える
  assert.equal(
    await enqueueTaskJob(db, couple, task, 'classification', {
      text: '衣装の相談です',
      params: {},
    }),
    id,
  );
  const stored = await db.prepare('SELECT input_ref FROM ai_jobs WHERE id=?').bind(id).first();
  assert.ok(!stored.input_ref.includes('衣装'));
  await assert.rejects(jobRow(db, otherVenue, id), { status: 404 });
  await assert.rejects(jobRow(db, couple, id), { status: 404 });

  const claimed = await workerClaim(db, 'gpu-1', ['classification']);
  assert.equal(claimed.id, id);
  assert.equal(claimed.input_ref.text, '衣装の相談です');
  assert.match(claimed.prompt_text, /カテゴリ/);
  assert.equal(await workerClaim(db, 'gpu-2', ['classification']), null);
  // 処理中は古い入力で走っているので、再提出は別ジョブにする
  const next = await enqueueTaskJob(db, couple, task, 'classification', {
    text: '再提出',
    params: {},
  });
  assert.notEqual(next, id);
  await db.prepare("UPDATE ai_jobs SET status='discarded' WHERE id=?").bind(next).run();

  // 掴んだワーカー以外は書けない。スキーマ外の出力も保存しない
  assert.equal(
    await workerComplete(db, 'gpu-2', { id, output: { labels: ['衣装'], confidence: 0.9 } }),
    false,
  );
  await assert.rejects(workerComplete(db, 'gpu-1', { id, output: { labels: ['謎'] } }), {
    status: 422,
  });
  assert.equal(
    await workerComplete(db, 'gpu-1', { id, output: { labels: ['衣装'], confidence: 0.9 } }),
    true,
  );

  const done = await latestJobForTask(db, planner, task, 'classification', '衣装の相談です');
  assert.equal(done.status, 'done');
  assert.deepEqual(done.output.labels, ['衣装']);
  await assert.rejects(reviewJob(db, planner, id, 'confirmed', { labels: ['謎'] }), {
    status: 400,
  });
  await reviewJob(db, planner, id, 'confirmed', { labels: ['費用'], confidence: 1 });
  assert.deepEqual((await jobRow(db, planner, id)).reviewed_output.labels, ['費用']);
  await assert.rejects(reviewJob(db, planner, id, 'discarded'), { status: 409 });
});

test('3分応答のないジョブは戻し、3回目で失敗にする', async () => {
  const id = await enqueueJob(db, planner, {
    caseId: ids.caseA,
    jobType: 'draft',
    relatedTaskId: task,
    input: { text: '下書き', params: {} },
  });
  await assert.rejects(
    enqueueJob(db, otherVenue, { caseId: ids.caseA, jobType: 'draft', input: { params: {} } }),
    { status: 404 },
  );
  const old = new Date(Date.now() - AI_JOB_STALE_MS - 1000).toISOString();
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    assert.equal((await workerClaim(db, 'gpu-1', ['draft'])).id, id);
    await db.prepare('UPDATE ai_jobs SET locked_at=? WHERE id=?').bind(old, id).run();
  }
  assert.equal(await workerClaim(db, 'gpu-1', ['draft']), null);
  assert.equal((await jobRow(db, planner, id)).status, 'failed');
});

test('Workers AI でアプリ内処理する。形式違いは作り直し、応答なしは3分で回収する', async () => {
  await db
    .prepare("UPDATE ai_jobs SET status='discarded' WHERE status IN ('queued','processing')")
    .run();
  const id = await enqueueJob(db, planner, {
    caseId: ids.caseA,
    jobType: 'draft',
    relatedTaskId: task,
    input: { text: 'お礼の下書き', params: {} },
  });
  const calls = [];
  const replies = [{ response: { wrong: true } }, { response: { text: 'ありがとうございました' } }];
  const ai = {
    run: async (model, input) => {
      calls.push({ model, input });
      return replies.shift();
    },
  };
  assert.equal(await runAiJobs(db, ai), 1);
  assert.equal(calls.length, 2);
  // テンプレートに残る旧モデル名（Ollama 用）ではなく Workers AI のモデルを使う
  assert.match(calls[0].model, /^@cf\//);
  assert.equal(calls[0].input.messages[1].content, 'お礼の下書き');
  const done = await jobRow(db, planner, id);
  assert.equal(done.status, 'done');
  assert.equal(done.output.text, 'ありがとうございました');
  assert.equal(await runAiJobs(db, ai), 0);

  // 応答後の処理が途中で打ち切られたジョブは、3分たったら取り直す
  const stuck = await enqueueJob(db, planner, {
    caseId: ids.caseA,
    jobType: 'draft',
    relatedTaskId: task,
    input: { text: '途中で止まる', params: {} },
  });
  await workerClaim(db, 'workers-ai', ['draft']);
  await db
    .prepare('UPDATE ai_jobs SET locked_at=? WHERE id=?')
    .bind(new Date(Date.now() - AI_JOB_STALE_MS - 1000).toISOString(), stuck)
    .run();
  const fail = { run: async () => ({ response: 'not json' }) };
  assert.equal(await runAiJobs(db, fail, 1), 1);
  const retried = await db
    .prepare('SELECT status,attempts FROM ai_jobs WHERE id=?')
    .bind(stuck)
    .first();
  assert.deepEqual({ ...retried }, { status: 'processing', attempts: 2 });
});

// #746: 前の提出への指摘を、出し直した提出の指摘として見せない
test('不備チェックは、いまの提出内容に対する結果だけを返し、出し直した内容もすぐ依頼できる', async () => {
  const schema = { csvSchema: { columns: [{ name: '氏名', required: true }] } };
  const bucket = platform.env.FILES;
  const csv = { object_path: 'defect.csv', original_filename: '名簿.csv', mime_type: 'text/csv' };
  // 確認画面と不備チェックAPIが、提出中のCSVから同じ本文を作る
  const submitted = async (body) => {
    await bucket.put(csv.object_path, body);
    return (await checkStoredCsv(bucket, csv, schema)).llmInput;
  };
  const request = (text, submissionId) =>
    enqueueTaskJob(db, planner, task, 'defect_check', {
      ref: { table: 'task_submissions', id: submissionId },
      text,
      params: {},
    });
  const shown = (text) => latestJobForTask(db, planner, task, 'defect_check', text);
  const finish = async (id) => {
    assert.equal((await workerClaim(db, 'gpu-1', ['defect_check'])).id, id);
    assert.equal(await workerComplete(db, 'gpu-1', { id, output: { findings: [] } }), true);
  };

  const first = await submitted('氏名\n山田 太郎様\n');
  const firstJob = await request(first, 'submission-1');
  await finish(firstJob);
  assert.equal((await shown(first)).id, firstJob);

  // 差し戻し後の再提出（別の提出）。前の結果は採用も破棄もしていない
  const second = await submitted('氏名\n山田 太郎\n');
  assert.equal(await shown(second), null);
  const secondJob = await request(second, 'submission-2');
  assert.notEqual(secondJob, firstJob);
  assert.equal((await shown(second)).status, 'queued');
  await finish(secondJob);
  assert.equal((await shown(second)).status, 'done');

  // 確認前の差し替え（同じ提出の上書き）
  const third = await submitted('氏名\n山田 次郎\n');
  assert.equal(await shown(third), null);
  const thirdJob = await request(third, 'submission-2');
  assert.equal((await shown(third)).id, thirdJob);
  // 差し戻した提出の画面では、その提出への結果を引き続き見られる
  assert.equal((await shown(first)).id, firstJob);
});
