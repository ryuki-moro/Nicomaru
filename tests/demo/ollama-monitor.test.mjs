import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { test } from 'node:test';

import { startOllamaMonitor, summarizeResponse } from '../../scripts/ollama-monitor.mjs';

test('応答の要約: stream なしの JSON と NDJSON から本文・トークン数・速度を取る', () => {
  const single = summarizeResponse(
    JSON.stringify({
      response: '{"ok":true}',
      eval_count: 20,
      eval_duration: 1e9,
      load_duration: 2e9,
    }),
  );
  assert.equal(single.output, '{"ok":true}');
  assert.equal(single.tokensPerSec, 20);
  assert.equal(single.loadMs, 2000);
  const ndjson = summarizeResponse(
    '{"response":"a"}\n{"response":"b","done":true,"eval_count":2}\n',
  );
  assert.equal(ndjson.output, 'ab');
  assert.equal(ndjson.outputTokens, 2);
});

test('中継: 生成依頼をそのまま Ollama に渡し、開始と終了を画面へ流す', async () => {
  const seen = [];
  const ollama = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ path: req.url, auth: req.headers.authorization, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/api/ps')
        return res.end(JSON.stringify({ models: [{ name: 'gemma3:12b' }] }));
      res.end(
        JSON.stringify({ response: '{"x":1}', done: true, eval_count: 5, eval_duration: 5e8 }),
      );
    });
  });
  await new Promise((resolve) => ollama.listen(0, '127.0.0.1', resolve));
  const monitor = await startOllamaMonitor({
    upstream: `http://127.0.0.1:${ollama.address().port}`,
    apiKey: 'k',
    port: 3197,
  });
  try {
    const events = await fetch(monitor.url.replace(/\/$/, '/events'));
    const reader = events.body.getReader();
    const response = await fetch(`${monitor.endpoint}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer k' },
      body: JSON.stringify({ model: 'gemma3:12b', prompt: '指示\n\n---\n入力です', stream: false }),
    });
    assert.deepEqual(await response.json(), {
      response: '{"x":1}',
      done: true,
      eval_count: 5,
      eval_duration: 5e8,
    });
    const generate = seen.find((s) => s.path === '/api/generate');
    assert.equal(generate.auth, 'Bearer k');
    assert.equal(JSON.parse(generate.body).prompt, '指示\n\n---\n入力です');

    let text = '';
    while (!text.includes('event: end'))
      text += new TextDecoder().decode((await reader.read()).value);
    assert.match(text, /event: start/);
    const end = JSON.parse(text.split('event: end\ndata: ')[1].split('\n')[0]);
    assert.equal(end.record.status, 'ok');
    assert.equal(end.record.input, '入力です');
    assert.equal(end.record.tokensPerSec, 10);
    assert.equal(end.totals.ok, 1);
    await reader.cancel();

    // 想定外のホスト名は受けない
    const status = await new Promise((resolve) =>
      get(monitor.url, { headers: { host: 'evil.example:3197' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }),
    );
    assert.equal(status, 404);
  } finally {
    await monitor.close();
    ollama.close();
  }
});

test('窓口経由（/api/ps が無い）でも、届いていれば「つながっている」と出す', async () => {
  const gateway = createServer((req, res) => {
    if (req.url !== '/api/tags') return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ models: [{ name: 'gemma3:12b' }] }));
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const monitor = await startOllamaMonitor({
    upstream: `http://127.0.0.1:${gateway.address().port}`,
    port: 3198,
  });
  try {
    const reader = (await fetch(`${monitor.url}events`)).body.getReader();
    let text = '';
    while (!text.includes('event: status'))
      text += new TextDecoder().decode((await reader.read()).value);
    const status = JSON.parse(text.split('event: status\ndata: ')[1].split('\n')[0]);
    assert.equal(status.ollama.reachable, true);
    assert.equal(status.loaded, null);
    await reader.cancel();
  } finally {
    await monitor.close();
    gateway.close();
  }
});

test('ジョブ: ワーカーの通知と生成を1件にまとめ、目印のヘッダーは Ollama へ渡さない', async () => {
  const seenHeaders = [];
  const ollama = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      seenHeaders.push(req.headers);
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/api/ps') return res.end('{"models":[]}');
      res.end(JSON.stringify({ response: '{"labels":["衣装"]}', done: true }));
    });
  });
  await new Promise((resolve) => ollama.listen(0, '127.0.0.1', resolve));
  const monitor = await startOllamaMonitor({
    upstream: `http://127.0.0.1:${ollama.address().port}`,
    port: 3199,
  });
  const report = (body, type = 'application/json') =>
    fetch(`${monitor.url}report`, {
      method: 'POST',
      headers: { 'content-type': type },
      body: JSON.stringify(body),
    });
  try {
    const reader = (await fetch(`${monitor.url}events`)).body.getReader();
    assert.equal(
      (
        await report({
          event: 'claimed',
          jobId: 'j1',
          jobType: 'classification',
          label: '自由記述の分類',
          input: 'メモ',
        })
      ).status,
      204,
    );
    await fetch(`${monitor.endpoint}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-job-id': 'j1', 'x-ai-attempt': '1' },
      body: JSON.stringify({ model: 'gemma3:12b', prompt: 'p\n\n---\nメモ' }),
    }).then((r) => r.json());
    await report({ event: 'validated', jobId: 'j1', attempt: 1, ok: true });
    await report({ event: 'finished', jobId: 'j1', status: 'done', output: { labels: ['衣装'] } });
    // フォーム送信（text/plain）や形の違う通知は受けない
    assert.equal((await report({ event: 'claimed', jobId: 'x' }, 'text/plain')).status, 415);
    assert.equal((await report({ event: 'unknown', jobId: 'j1' })).status, 400);
    // 型の崩れた値でも落ちない
    assert.equal(
      (await report({ event: 'claimed', jobId: 'j2', label: { toString: null } })).status,
      204,
    );
    assert.equal((await fetch(monitor.url)).status, 200);

    let text = '';
    while (!text.includes('"status":"done"'))
      text += new TextDecoder().decode((await reader.read()).value);
    const jobs = text
      .split('event: job\ndata: ')
      .slice(1)
      .map((chunk) => JSON.parse(chunk.split('\n')[0]));
    const last = jobs.filter((j) => j.jobId === 'j1').at(-1);
    assert.equal(last.label, '自由記述の分類');
    assert.equal(last.calls.length, 1);
    assert.equal(last.calls[0].attempt, 1);
    assert.equal(last.calls[0].status, 'ok');
    assert.deepEqual(
      last.checks.map((c) => c.ok),
      [true],
    );
    assert.deepEqual(JSON.parse(last.result.output), { labels: ['衣装'] });
    assert.ok(seenHeaders.every((h) => !h['x-ai-job-id'] && !h['x-ai-attempt']));
    await reader.cancel();
  } finally {
    await monitor.close();
    ollama.close();
  }
});
