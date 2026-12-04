// AIデモのLLM（Ollama）が実際に動いているかを見る画面。
//   ワーカー → 監視の中継（http://127.0.0.1:3107/ollama）→ Ollama の順に通し、
//   生成の開始・終了・所要時間・トークン数を記録して http://127.0.0.1:3107/ に流す。
//   あわせて Ollama の /api/ps（読み込み中のモデル・VRAM）を2秒ごとに見る。
//   このPCの Ollama なら nvidia-smi で GPU 使用率も見る。
// 単体でも起動できる: node scripts/ollama-monitor.mjs（中継は OLLAMA_ENDPOINT を http://127.0.0.1:3107/ollama にした相手だけが通る）
// 中継・画面はこのPCのループバックだけで待ち受け、記録はメモリにだけ置く（ファイルに残さない）。
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pathToFileURL } from 'node:url';

export const MONITOR_PORT = 3107;
const HISTORY = 50;
const JOB_HISTORY = 30;
const PREVIEW = 1200;
const LONG = 6000;
const REPORT_LIMIT = 512 * 1024;
/** 1ジョブに残す生成・検査の上限（ワーカーは最大3回なので、超えるのは異常な通知だけ） */
const PER_JOB = 20;

const clip = (text, max = PREVIEW) =>
  typeof text === 'string' && text.length > max ? `${text.slice(0, max)}…` : (text ?? '');

/** 生成APIの応答（stream なしの JSON、または NDJSON）から本文と統計を取り出す */
export function summarizeResponse(text) {
  const lines = text.split('\n').filter((l) => l.trim());
  let body = '';
  let last = {};
  for (const line of lines) {
    try {
      last = JSON.parse(line);
    } catch {
      continue;
    }
    body += last.response ?? last.message?.content ?? '';
  }
  const ns = (v) => (typeof v === 'number' ? v / 1e6 : null);
  const evalMs = ns(last.eval_duration);
  return {
    output: body,
    error: last.error ?? null,
    loadMs: ns(last.load_duration),
    promptTokens: last.prompt_eval_count ?? null,
    promptMs: ns(last.prompt_eval_duration),
    outputTokens: last.eval_count ?? null,
    evalMs,
    tokensPerSec: evalMs && last.eval_count ? (last.eval_count / evalMs) * 1000 : null,
  };
}

/** プロンプトから「指示」と「入力」を分ける（ワーカーは 指示\n\n---\n入力 の形で送る） */
function splitPrompt(prompt = '') {
  const i = prompt.lastIndexOf('\n---\n');
  return i < 0
    ? { instruction: prompt, input: '' }
    : { instruction: prompt.slice(0, i), input: prompt.slice(i + 5) };
}

function gpuStats() {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      [
        '--query-gpu=name,utilization.gpu,memory.used,memory.total',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 3000, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(null);
        const [name, util, used, total] = stdout
          .split('\n')[0]
          .split(',')
          .map((s) => s.trim());
        resolve({ name, util: Number(util), usedMb: Number(used), totalMb: Number(total) });
      },
    );
  });
}

/**
 * 監視の中継と画面を起動する。
 * @param {{ upstream: string, apiKey?: string, model?: string, port?: number, log?: (m: string) => void }} options
 * @returns {Promise<{ url: string, endpoint: string, close: () => Promise<void> }>}
 */
export async function startOllamaMonitor({
  upstream,
  apiKey,
  model,
  port = MONITOR_PORT,
  log = () => {},
}) {
  const base = new URL(upstream.replace(/\/+$/, ''));
  const isLocal = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(base.hostname);
  const authHeaders = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  const clients = new Set();
  const state = {
    upstream: base.origin + base.pathname.replace(/\/$/, ''),
    expectedModel: model ?? null,
    startedAt: Date.now(),
    ollama: { reachable: null, checkedAt: null, latencyMs: null, version: null, error: null },
    loaded: [],
    gpu: null,
    active: [],
    history: [],
    // ワーカーから届いたジョブ（新しい順）。入力→生成（試行ごと）→形式チェック→結果 をまとめて持つ
    jobs: [],
    totals: { requests: 0, ok: 0, failed: 0, outputTokens: 0, totalMs: 0 },
  };
  let seq = 0;

  const broadcast = (type, data) => {
    const chunk = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(chunk);
  };

  /** ジョブを探し、無ければ作る（通知と生成の到着順は前後しうる） */
  function job(jobId) {
    let found = state.jobs.find((j) => j.jobId === jobId);
    if (!found) {
      found = { jobId, startedAt: Date.now(), calls: [], checks: [], result: null };
      state.jobs.unshift(found);
      state.jobs.length = Math.min(state.jobs.length, JOB_HISTORY);
    }
    return found;
  }

  /** ワーカーからの通知（claimed / validated / finished）を反映する */
  function applyReport(event) {
    // 文字列・数値以外の値は捨てる（通知の形が崩れていても落ちないように）
    const text = (value, max = LONG) => (typeof value === 'string' ? clip(value, max) : '');
    const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    if (typeof event?.jobId !== 'string' || !event.jobId) return false;
    let target = job(event.jobId);
    if (event.event === 'claimed') {
      // 滞留回収で同じジョブがもう一度取り出されたら（前回の完了通知の有無によらず）、
      // 前回の記録とは分けて最初から数える。受付前に届いた生成だけの仮の記録はそのまま使う
      if (target.label !== undefined) {
        state.jobs = state.jobs.filter((j) => j !== target);
        target = job(event.jobId);
      }
      Object.assign(target, {
        jobType: text(event.jobType, 100),
        label: text(event.label, 100) || text(event.jobType, 100),
        model: text(event.model, 200),
        attempts: num(event.attempts),
        instruction: text(event.instruction),
        input: text(event.input),
      });
    } else if (event.event === 'validated') {
      if (target.checks.length >= PER_JOB) return false;
      target.checks.push({
        attempt: num(event.attempt),
        ok: event.ok === true,
        error: text(event.error, 600) || null,
        at: Date.now(),
      });
    } else if (event.event === 'finished') {
      target.result = {
        status: ['done', 'retry', 'failed'].includes(event.status) ? event.status : 'failed',
        error: text(event.error, 1000) || null,
        output:
          event.output === undefined ? null : clip(JSON.stringify(event.output, null, 2), LONG),
        ms: num(event.ms) || Date.now() - target.startedAt,
      };
      target.endedAt = Date.now();
    } else return false;
    broadcast('job', target);
    return true;
  }

  async function poll() {
    const t0 = Date.now();
    try {
      const get = (path) =>
        fetch(`${state.upstream}${path}`, {
          headers: authHeaders,
          signal: AbortSignal.timeout(4000),
        });
      const response = await get('/api/ps');
      if (response.status === 404) {
        // ai-agent-lab の窓口（llm_gateway.py）は /api/tags と /api/generate しか持たない。
        // 届くかどうかだけ /api/tags で確かめ、読み込み状況は「見られない」（null）とする
        const tags = await get('/api/tags');
        if (!tags.ok)
          throw new Error(
            tags.status === 401 ? '合言葉が違います（HTTP 401）' : `HTTP ${tags.status}`,
          );
        state.loaded = null;
      } else {
        if (!response.ok)
          throw new Error(
            response.status === 401 ? '合言葉が違います（HTTP 401）' : `HTTP ${response.status}`,
          );
        const { models = [] } = await response.json();
        state.loaded = models.map((m) => ({
          name: m.name,
          sizeVram: m.size_vram ?? null,
          size: m.size ?? null,
          expiresAt: m.expires_at ?? null,
          parameterSize: m.details?.parameter_size ?? null,
          quantization: m.details?.quantization_level ?? null,
          contextLength: m.context_length ?? null,
        }));
      }
      state.ollama = { ...state.ollama, reachable: true, latencyMs: Date.now() - t0, error: null };
      if (!state.ollama.version) {
        const v = await get('/api/version')
          .then((r) => (r.ok ? r.json() : {}))
          .catch(() => ({}));
        state.ollama.version = v.version ?? null;
      }
    } catch (error) {
      state.ollama = {
        ...state.ollama,
        reachable: false,
        latencyMs: null,
        error: error.name === 'TimeoutError' ? '4秒以内に応答がありません' : error.message,
      };
      state.loaded = [];
    }
    state.ollama.checkedAt = Date.now();
    if (isLocal) state.gpu = await gpuStats();
    broadcast('status', { ollama: state.ollama, loaded: state.loaded, gpu: state.gpu });
  }

  function proxy(req, res, path) {
    const target = new URL(state.upstream + path);
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const watched = req.method === 'POST' && /^\/api\/(generate|chat)$/.test(target.pathname);
    const chunksIn = [];
    let record;

    const headers = { ...req.headers, host: target.host };
    delete headers['content-length'];
    delete headers['transfer-encoding'];
    // ワーカーが付けた目印（どのジョブの何回目か）は Ollama へ渡さない
    const traceId = headers['x-ai-job-id'];
    const traceAttempt = Number(headers['x-ai-attempt']) || null;
    delete headers['x-ai-job-id'];
    delete headers['x-ai-attempt'];
    req.on('data', (c) => chunksIn.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunksIn);
      if (watched) {
        let payload = {};
        try {
          payload = JSON.parse(body.toString('utf8'));
        } catch {}
        const prompt =
          payload.prompt ?? (payload.messages ?? []).map((m) => m.content).join('\n\n');
        const { instruction, input } = splitPrompt(prompt);
        record = {
          id: ++seq,
          model: payload.model ?? '(不明)',
          endpoint: target.pathname,
          startedAt: Date.now(),
          structured: Boolean(payload.format),
          promptChars: prompt.length,
          instruction: clip(instruction, LONG),
          input: clip(input, LONG),
          status: 'running',
          jobId: typeof traceId === 'string' ? traceId : null,
          attempt: traceAttempt,
        };
        state.active.push(record);
        state.totals.requests++;
        broadcast('start', record);
        if (record.jobId) {
          const entry = job(record.jobId);
          if (entry.calls.length < PER_JOB) entry.calls.push(record);
          broadcast('job', entry);
        }
      }
      const upstreamReq = send(
        target,
        { method: req.method, headers: { ...headers, 'content-length': body.length } },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          const out = [];
          upstreamRes.on('data', (c) => {
            if (watched) out.push(c);
            res.write(c);
          });
          upstreamRes.on('end', () => {
            res.end();
            if (watched) finish(upstreamRes.statusCode ?? 0, Buffer.concat(out).toString('utf8'));
          });
        },
      );
      upstreamReq.on('error', (error) => {
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `Ollama に届きません: ${error.message}` }));
        if (watched) finish(0, JSON.stringify({ error: `Ollama に届きません: ${error.message}` }));
      });
      upstreamReq.end(body);
    });

    function finish(status, text) {
      const summary = summarizeResponse(text);
      const ok = status >= 200 && status < 300 && !summary.error;
      Object.assign(record, summary, {
        output: clip(summary.output, LONG),
        status: ok ? 'ok' : 'failed',
        httpStatus: status,
        error: ok ? null : (summary.error ?? `HTTP ${status}`),
        endedAt: Date.now(),
        totalMs: Date.now() - record.startedAt,
      });
      state.active = state.active.filter((r) => r !== record);
      state.history.unshift(record);
      state.history.length = Math.min(state.history.length, HISTORY);
      if (ok) {
        state.totals.ok++;
        state.totals.outputTokens += record.outputTokens ?? 0;
        state.totals.totalMs += record.totalMs;
      } else state.totals.failed++;
      broadcast('end', { record, totals: state.totals });
      if (record.jobId) broadcast('job', job(record.jobId));
      poll();
    }
  }

  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const server = createServer(async (req, res) => {
    // 想定したホスト名以外は受けない（DNS rebinding 対策）
    if (!allowedHosts.has(req.headers.host ?? '')) return res.writeHead(404).end();
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname.startsWith('/ollama/'))
      return proxy(req, res, url.pathname.slice(7) + url.search);
    if (url.pathname === '/report' && req.method === 'POST') {
      // JSON 以外は受けない（よそのサイトのフォーム送信など、事前確認の要らない送信で偽の記録を入れさせない）
      if (!req.headers['content-type']?.startsWith('application/json'))
        return res.writeHead(415).end();
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > REPORT_LIMIT) req.destroy();
        else chunks.push(c);
      });
      req.on('end', () => {
        let event;
        try {
          event = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {}
        let applied = false;
        try {
          applied = applyReport(event);
        } catch {}
        res.writeHead(applied ? 204 : 400).end();
      });
      return;
    }
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (url.pathname === '/') {
      const html = await readFile(new URL('./ollama-monitor.html', import.meta.url), 'utf8');
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      return res.end(html);
    }
    if (url.pathname === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.write(`event: snapshot\ndata: ${JSON.stringify(state)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const timer = setInterval(poll, 2000);
  // SSE の接続が中継やブラウザに切られないよう、ときどき空行を送る
  const keepAlive = setInterval(() => {
    for (const res of clients) res.write(': ping\n\n');
  }, 15000);
  poll();
  const url = `http://127.0.0.1:${port}/`;
  log(`LLMの動きを見る画面: ${url}`);
  return {
    url,
    endpoint: `http://127.0.0.1:${port}/ollama`,
    close: async () => {
      clearInterval(timer);
      clearInterval(keepAlive);
      for (const res of clients) res.end();
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const upstream = process.env.OLLAMA_ENDPOINT ?? 'http://127.0.0.1:11434';
  await startOllamaMonitor({
    upstream,
    apiKey: process.env.OLLAMA_API_KEY,
    model: process.env.OLLAMA_MODEL,
    log: console.log,
  }).catch((error) => {
    console.error(`${MONITOR_PORT}番で起動できません（${error.code ?? error.message}）`);
    process.exit(1);
  });
  console.log(`監視対象: ${upstream}`);
}
