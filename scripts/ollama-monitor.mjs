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
const PREVIEW = 1200;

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
    totals: { requests: 0, ok: 0, failed: 0, outputTokens: 0, totalMs: 0 },
  };
  let seq = 0;

  const broadcast = (type, data) => {
    const chunk = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(chunk);
  };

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
          instruction: clip(instruction, 400),
          input: clip(input),
          status: 'running',
        };
        state.active.push(record);
        state.totals.requests++;
        broadcast('start', record);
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
        output: clip(summary.output),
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
