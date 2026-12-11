/**
 * アプリ内で AI ジョブを処理する（Cloudflare Workers AI）。
 *
 * ローカルLLMワーカー（worker/ai-worker.ts）と同じ「取得→生成→検証→書込み」を、
 * 外部プロセスを介さずアプリ自身が行う。ジョブキュー（ai_jobs）・暗号化・式場境界・
 * プランナー確認（7-1）は従来の関数をそのまま通す。
 *
 * 起動のきっかけはジョブ投入と、画面からの状態確認（ポーリング）。応答を返したあとに
 * waitUntil で処理するため、1回に扱う件数を絞り、Workers の実行時間に収める。
 */
import { callWorkersAi, workersAiModel, type WorkersAiBinding } from '@/lib/ai/workersAi';
import { validateAiOutput, AI_JOB_TYPES } from '@/lib/ai/schemas';
import type { D1Database } from '@cloudflare/workers-types';

import { workerClaim, workerComplete, workerPing } from './ai';
import { localDB, runInBackground, workersAi } from './runtime';

/** ai_jobs.locked_by／ai_worker_heartbeats に記録する名前 */
export const WORKERS_AI_WORKER = 'workers-ai';
/** スキーマ不一致のとき、その場で生成し直す回数（実行時間に収めるためワーカーより少なくする） */
const VALIDATION_TRIES = 2;
/** 1回の起動で処理する件数 */
const JOBS_PER_RUN = 2;
/**
 * アプリ内の処理は応答後の待ち時間（waitUntil）の中で終わるため、
 * 30分（7-3）も待たずに掴みっぱなしのジョブを回収する。
 */
export const WORKERS_AI_STALE_MS = 3 * 60_000;

/** 1件処理する。処理したら true、キューが空なら false。 */
async function runOne(db: D1Database, ai: WorkersAiBinding): Promise<boolean> {
  const job = await workerClaim(db, WORKERS_AI_WORKER, AI_JOB_TYPES, {
    ownStaleMs: WORKERS_AI_STALE_MS,
  });
  if (!job) return false;
  const model = workersAiModel(job.model_name);
  // プロンプトは ai_prompt_templates（DB管理）から来る。無ければ設定漏れとして失敗させる（7-6）。
  if (!job.prompt_text) {
    await workerComplete(db, WORKERS_AI_WORKER, {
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
        await workerComplete(db, WORKERS_AI_WORKER, { id: job.id, output: checked.value, model });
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
  // 上限未満なら processing のまま残し、回収（WORKERS_AI_STALE_MS）後に再試行させる。
  if (job.attempts >= 3) {
    await workerComplete(db, WORKERS_AI_WORKER, { id: job.id, error: lastError, model });
  }
  return true;
}

/** 待っているジョブを Workers AI で処理する。 */
export async function runAiJobs(
  db: D1Database,
  ai: WorkersAiBinding,
  limit = JOBS_PER_RUN,
): Promise<number> {
  // 心拍は記録のため（どのエンジンが動いたか）。利用可否は束縛の有無で判断する。
  await workerPing(db, WORKERS_AI_WORKER, null);
  let processed = 0;
  while (processed < limit && (await runOne(db, ai))) processed++;
  return processed;
}

/**
 * Workers AI が使える環境なら、応答後にジョブ処理を走らせる。
 * 使えない環境（ローカルワーカー運用・テスト）では何もしない。投入側の処理は止めない。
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
