/**
 * AIジョブワーカー（機能9-6、Phase 3）。
 *
 * 正本: 基本設計書 Version 1.2 7-3「ジョブキュー・処理アーキテクチャ」／7-6「内製AIアシスタント基盤」。
 *
 *   「ローカルLLMサーバー上で稼働するTypeScript（Node.js）プロセス。
 *     ジョブ取得→プロンプト構築→Ollama呼び出し→出力検証→結果書き込みを担う。多重起動可」
 *   「受け渡しはプル型（ワーカーからのアウトバウンド接続のみ）とし、
 *     ローカルLLMサーバーを外部公開しない」
 *   「ポーリング間隔は30秒」
 *   ワーカーは共有トークンでアプリのHTTPS APIへ接続する。
 *
 * 【なぜアプリ本体と別プロセスなのか】
 * 推論は数十秒かかることがあり、Vercel のサーバーレス実行時間に収まらない（2-2-1）。
 * また GPU は校内・自宅のPCにしかない。だから「アプリが呼びに行く」のではなく
 * 「GPUのある側が取りに来る」向きにする。この向きなら、
 * ローカルLLMサーバーを外部公開せずに済む（7-1 のデータ保護とも整合する）。
 *
 * 起動:
 *   AI_WORKER_API_URL=https://nicomaru.nicomaru-app.workers.dev \
 *   AI_WORKER_TOKEN=<token> \
 *   OLLAMA_ENDPOINT=http://localhost:11434 \
 *   npx tsx worker/ai-worker.ts
 */
import { hostname } from 'node:os';

import { z } from 'zod';

import { callOllama } from './ollama';

import {
  AI_JOB_TYPE_LABEL,
  AI_JOB_TYPES,
  AI_OUTPUT_SCHEMAS,
  validateAiOutput,
  type AiJobType,
} from '../src/lib/ai/schemas';

/** 出力スキーマを Ollama の structured outputs に渡す形（文法制約で enum・必須項目を守らせる） */
function outputFormat(jobType: AiJobType): Record<string, unknown> {
  const schema: Record<string, unknown> = z.toJSONSchema(AI_OUTPUT_SCHEMAS[jobType], {
    io: 'output',
  });
  delete schema.$schema;
  return schema;
}
/** スキーマ不一致のとき、滞留回収（30分）を待たずにその場で生成し直す回数 */
const VALIDATION_TRIES = 3;

/** 7-3「ポーリング間隔は30秒」。 */
const POLL_INTERVAL_MS = Number(process.env.AI_WORKER_POLL_MS) || 30_000;
/** ジョブが無いときに待つ時間。空振りでログを埋めないよう間隔は同じにする。 */
const IDLE_INTERVAL_MS = POLL_INTERVAL_MS;

/**
 * 7-6「job_type ごとに使用モデルを設定で切り替え可能とする」の既定値。
 *
 * 13-1 の開発チーム決定により既定は gemma3:12b。
 * ローカル環境で 9-1 分類と 9-5 起票案を実際に流し、
 * 7-2 のJSONスキーマに適合する出力が返ることを確認して選んだ。
 * VRAM が足りない環境では OLLAMA_MODEL=qwen2.5:7b を渡す。
 * job_type ごとの切り替えは ai_prompt_templates.model_name（DB管理）が優先される。
 */
const DEFAULT_MODEL = process.env.OLLAMA_MODEL ?? 'gemma3:12b';

interface ClaimedJob {
  id: string;
  job_type: AiJobType;
  input_ref: {
    ref?: { table: string; id: string };
    text?: string;
    params?: Record<string, unknown>;
  };
  model_name: string | null;
  prompt_text: string | null;
  attempts: number;
}

/** ジョブの受け渡し口。アプリの /api/internal/ai-worker。 */
interface Queue {
  ping(): Promise<void>;
  claim(): Promise<ClaimedJob | null>;
  complete(id: string, output: unknown, error: string | null, model: string): Promise<void>;
  close(): Promise<void>;
}

const workerId = `${hostname()}:${process.pid}`;
let stopping = false;

/**
 * D1版。DB接続情報を配らず、3操作しかできない共有トークンだけを持たせる（7-3）。
 * 向きはワーカー→アプリのアウトバウンドのままなので、LLMサーバーを外部公開しない。
 */
function httpQueue(baseUrl: string, token: string): Queue {
  const { protocol, hostname: host } = new URL(baseUrl);
  if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(host)) {
    throw new Error(
      'AI_WORKER_API_URL は https で指定してください（トークンを平文で送らないため）',
    );
  }
  const call = async <T>(body: Record<string, unknown>): Promise<T> => {
    const response = await fetch(new URL('/api/internal/ai-worker', baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ worker: workerId, ...body }),
    });
    if (!response.ok) throw new Error(`アプリがエラーを返しました: ${response.status}`);
    return (await response.json()) as T;
  };
  return {
    ping: async () => {
      await call({ action: 'ping', model: DEFAULT_MODEL });
    },
    claim: async () =>
      (await call<{ job: ClaimedJob | null }>({ action: 'claim', jobTypes: AI_JOB_TYPES })).job,
    complete: async (id, output, error, model) => {
      await call({ action: 'complete', id, output: error ? undefined : output, error, model });
    },
    close: async () => undefined,
  };
}

/**
 * AIデモのモニター（scripts/ollama-monitor.mjs）へ処理の段階を知らせる先。
 * 「どの入力に・どの処理をして・何を返したか」を発表中に見せるためのもので、
 * 本文を含むため、このPCのループバック（http）だけを許す。未設定なら何も送らない（本番は未設定）。
 */
const MONITOR_URL = (() => {
  const raw = process.env.AI_WORKER_MONITOR_URL;
  if (!raw) return null;
  const url = new URL(raw);
  return url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)
    ? url.href
    : null;
})();

/** モニターへの通知。届かなくてもジョブ処理は止めない（待たない・失敗は無視する） */
function report(event: string, data: Record<string, unknown>): void {
  if (!MONITOR_URL) return;
  void fetch(MONITOR_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event, ...data }),
    signal: AbortSignal.timeout(1000),
  }).catch(() => undefined);
}

function log(message: string, extra?: unknown) {
  // 本文や個人情報は出さない（7-4）。出すのは job_type と id まで。
  console.log(`[ai-worker ${workerId}] ${message}`, extra ?? '');
}

/**
 * LLM へ渡す入力を組み立てる。
 *
 * 7-4「LLMへの入力は処理に必要な最小限の項目に限定する」。
 * input_ref.text（マスク済み）だけを渡し、参照先の本文を勝手に読みにいかない。
 * 参照先を読む必要がある job_type は、投入側が必要な分を text に入れて渡す。
 */
function buildInput(job: ClaimedJob): string {
  const parts: string[] = [];
  if (job.input_ref?.text) parts.push(job.input_ref.text);
  if (job.input_ref?.params && Object.keys(job.input_ref.params).length > 0) {
    parts.push(`パラメータ: ${JSON.stringify(job.input_ref.params)}`);
  }
  return parts.join('\n\n');
}

async function processJob(queue: Queue, job: ClaimedJob): Promise<void> {
  const model = job.model_name ?? DEFAULT_MODEL;
  const startedAt = Date.now();
  report('claimed', {
    jobId: job.id,
    jobType: job.job_type,
    label: AI_JOB_TYPE_LABEL[job.job_type],
    model,
    attempts: job.attempts,
    instruction: job.prompt_text,
    input: buildInput(job),
  });

  // プロンプトは ai_prompt_templates（DB管理）から来る（7-6）。
  // 見つからない場合はコードに埋め込んだ文言で代用せず、失敗させて設定漏れを表面化させる。
  if (!job.prompt_text) {
    await queue.complete(
      job.id,
      null,
      `job_type=${job.job_type} の有効なプロンプトテンプレートがありません`,
      model,
    );
    log('プロンプト未設定のため failed', { id: job.id, jobType: job.job_type });
    report('finished', {
      jobId: job.id,
      status: 'failed',
      error: 'プロンプトテンプレートがありません',
      ms: Date.now() - startedAt,
    });
    return;
  }

  try {
    // 7-6「ワーカーはLLM出力をJSONスキーマで検証してから ai_jobs.output に保存する」
    const format = outputFormat(job.job_type);
    let validated = validateAiOutput(job.job_type, null);
    for (let attempt = 1; attempt <= VALIDATION_TRIES; attempt++) {
      // モニターの中継が、この生成をどのジョブの何回目かに結び付けるための目印（中継で取り除く）
      const trace: Record<string, string> = MONITOR_URL
        ? { 'x-ai-job-id': job.id, 'x-ai-attempt': String(attempt) }
        : {};
      const raw = await callOllama(model, job.prompt_text, buildInput(job), format, trace);
      validated = validateAiOutput(job.job_type, raw);
      report('validated', {
        jobId: job.id,
        attempt,
        ok: validated.ok,
        error: validated.ok ? null : validated.error,
      });
      if (validated.ok) break;
      log('出力がスキーマに合いませんでした', { id: job.id, attempt, error: validated.error });
    }
    if (!validated.ok) {
      // 検証失敗はリトライの対象（上限を超えたら滞留回収が failed にする）。
      // ここで failed を書かずに processing のまま抜けると、
      // locked_at 超過で queued へ戻り、attempts が加算される（7-3）。
      log('出力がスキーマに合いませんでした。再試行に回します', {
        id: job.id,
        error: validated.error,
      });
      report('finished', {
        jobId: job.id,
        status: 'retry',
        error: `出力が形式に合いませんでした: ${validated.error}`,
        ms: Date.now() - startedAt,
      });
      return;
    }

    await queue.complete(job.id, validated.value, null, model);
    log('完了', { id: job.id, jobType: job.job_type, ms: Date.now() - startedAt });
    report('finished', {
      jobId: job.id,
      status: 'done',
      output: validated.value,
      ms: Date.now() - startedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // 試行上限に達していれば failed として確定させ、画面を手動運用へ倒す（7-1）。
    // 達していなければ processing のまま抜け、滞留回収で queued へ戻す。
    report('finished', {
      jobId: job.id,
      status: job.attempts >= 3 ? 'failed' : 'retry',
      error: message,
      ms: Date.now() - startedAt,
    });
    if (job.attempts >= 3) {
      await queue.complete(job.id, null, message, model);
      log('試行上限のため failed', { id: job.id, message });
    } else {
      log('失敗。再試行に回します', { id: job.id, message });
    }
  }
}

async function main(): Promise<void> {
  const apiUrl = process.env.AI_WORKER_API_URL;
  const token = process.env.AI_WORKER_TOKEN;
  let queue: Queue;
  if (apiUrl && token) queue = httpQueue(apiUrl, token);
  else {
    console.error('AI_WORKER_API_URL と AI_WORKER_TOKEN を設定してください（7-3）。');
    process.exit(1);
  }
  log('起動しました', { models: DEFAULT_MODEL, via: 'api' });

  const shutdown = () => {
    stopping = true;
    log('停止要求を受けました。処理中のジョブを終えてから終了します');
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  while (!stopping) {
    try {
      // 心拍。7-3 (4)「『利用不可』表示は、最終ポーリングから10分以上経過したことを
      // 判定条件とする」。ジョブの有無に関わらず毎回打つ。
      // ジョブが無い間は locked_at が動かないので、それでは「暇」と「停止」を区別できない。
      await queue.ping();

      const claimed = await queue.claim();
      if (!claimed) {
        await new Promise((resolve) => setTimeout(resolve, IDLE_INTERVAL_MS));
        continue;
      }

      await processJob(queue, claimed);
      // ジョブがあった直後は続けて取りに行く（滞留を減らす）
    } catch (error) {
      // 接続断などはここで拾う。落としてしまうと再起動まで止まる。
      log('ループでエラーが発生しました', error instanceof Error ? error.message : error);
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }

  await queue.close();
  log('終了しました');
}

main().catch((error) => {
  console.error('[ai-worker] 起動に失敗しました', error);
  process.exit(1);
});
