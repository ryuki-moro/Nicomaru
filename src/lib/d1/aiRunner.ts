/**
 * アプリ内で AI ジョブを処理する（Cloudflare Workers AI。7-6 の生成処理）。
 *
 * 「取得→生成→検証→書込み」を外部プロセスを介さずアプリ自身が行う。
 * ジョブキュー（ai_jobs）・暗号化・式場境界・プランナー確認（7-1）は ai.ts の関数を通す。
 *
 * 起動のきっかけはジョブ投入と、画面からの状態確認（ポーリング）。応答を返したあとに
 * waitUntil で処理するため、1回に扱う件数を絞り、Workers の実行時間に収める。
 */
import { callWorkersAi, workersAiModel, type WorkersAiBinding } from '@/lib/ai/workersAi';
import { validateAiOutput, AI_JOB_TYPES } from '@/lib/ai/schemas';
import type { D1Database } from '@cloudflare/workers-types';
import { randomUUID } from 'node:crypto';

import { AI_JOB_STALE_MS, workerClaim, workerComplete } from './ai';
import { localDB, runInBackground, workersAi } from './runtime';

/**
 * ai_jobs.locked_by に記録する名前の頭。実行ごとに固有の値を付け、
 * 3分で回収されて別の実行が取り直したジョブに、遅れて終わった古い実行が書き込めないようにする。
 */
export const WORKERS_AI_WORKER = 'workers-ai';
/** スキーマ不一致のとき、その場で生成し直す回数（応答後の実行時間に収める） */
const VALIDATION_TRIES = 2;
/** 1回の起動で処理する件数 */
const JOBS_PER_RUN = 2;
/** 1件処理する。処理したら true、キューが空なら false。 */
async function runOne(
  db: D1Database,
  ai: WorkersAiBinding,
  worker: string,
  jobTypes: readonly string[],
): Promise<boolean> {
  const job = await workerClaim(db, worker, jobTypes);
  if (!job) return false;
  const model = workersAiModel(job.model_name);
  // プロンプトは ai_prompt_templates（DB管理）から来る。無ければ設定漏れとして失敗させる（7-6）。
  if (!job.prompt_text) {
    await workerComplete(db, worker, {
      id: job.id,
      error: `job_type=${job.job_type} の有効なプロンプトテンプレートがありません`,
      model,
    });
    return true;
  }
  let lastError = '出力が形式に合いませんでした';
  for (let attempt = 1; attempt <= VALIDATION_TRIES; attempt++) {
    try {
      const raw = await callWorkersAi(ai, model, job.job_type, job.prompt_text, job.input_ref);
      const checked = validateAiOutput(job.job_type, raw);
      if (checked.ok) {
        await workerComplete(db, worker, { id: job.id, output: checked.value, model });
        return true;
      }
      lastError = `出力が形式に合いませんでした: ${checked.error}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    // 本文や個人情報は出さない（7-4）。出すのは job_type と id まで。
    console.warn('[workers-ai] 生成に失敗しました', { id: job.id, jobType: job.job_type, attempt });
  }
  // 試行上限なら失敗で確定させ、画面を手動運用へ倒す（7-1）。
  // 上限未満なら processing のまま残し、回収（AI_JOB_STALE_MS）後に再試行させる。
  if (job.attempts >= 3) {
    await workerComplete(db, worker, { id: job.id, error: lastError, model });
  }
  return true;
}

/** 待っているジョブを Workers AI で処理する。jobTypes で処理する種別を絞れる。 */
export async function runAiJobs(
  db: D1Database,
  ai: WorkersAiBinding,
  limit = JOBS_PER_RUN,
  jobTypes: readonly string[] = AI_JOB_TYPES,
): Promise<number> {
  const worker = `${WORKERS_AI_WORKER}:${randomUUID()}`;
  let processed = 0;
  while (processed < limit && (await runOne(db, ai, worker, jobTypes))) processed++;
  return processed;
}

/**
 * Workers AI が使える環境なら、応答後にジョブ処理を走らせる。
 * 使えない環境（束縛の無いローカル起動・テスト）では何もしない。投入側の処理は止めない。
 */
export async function kickAiJobs(): Promise<void> {
  try {
    const ai = await workersAi();
    if (!ai) return;
    const db = await localDB();
    await runInBackground(runAiJobs(db, ai));
  } catch (error) {
    console.warn('[workers-ai] ジョブ処理を開始できませんでした', error);
  }
}
