import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  callWorkersAi,
  readWorkersAiResult,
  WORKERS_AI_DEFAULT_MODEL,
  workersAiModel,
} from '@/lib/ai/workersAi';

describe('Workers AI 呼び出し', () => {
  it('Ollama のモデル名は使わず既定モデルにする', () => {
    expect(workersAiModel('gemma3:12b')).toBe(WORKERS_AI_DEFAULT_MODEL);
    expect(workersAiModel(null)).toBe(WORKERS_AI_DEFAULT_MODEL);
    expect(workersAiModel('@cf/meta/llama-3.1-8b-instruct')).toBe('@cf/meta/llama-3.1-8b-instruct');
  });

  it('{response} と OpenAI 互換の両方の応答を読む', () => {
    expect(readWorkersAiResult({ response: { a: 1 } })).toEqual({ a: 1 });
    expect(readWorkersAiResult({ response: '{"a":2}' })).toEqual({ a: 2 });
    expect(readWorkersAiResult({ choices: [{ message: { content: '{"a":3}' } }] })).toEqual({
      a: 3,
    });
    expect(() => readWorkersAiResult({})).toThrow('応答が空');
    expect(() => readWorkersAiResult({ response: 'not json' })).toThrow('JSONとして読めません');
  });

  it('プロンプトを system、入力を user に分け、出力スキーマを JSON Mode で渡す', async () => {
    let sent: { model: string; input: Record<string, unknown> } | undefined;
    const ai = {
      run: async (model: string, input: Record<string, unknown>) => {
        sent = { model, input };
        return { response: { labels: ['衣装'], confidence: 0.8 } };
      },
    };
    const out = await callWorkersAi(ai, 'm', 'classification', '分類してください', {
      text: '衣装の相談',
      params: {},
    });
    expect(out).toEqual({ labels: ['衣装'], confidence: 0.8 });
    expect(sent?.model).toBe('m');
    expect(sent?.input.messages).toEqual([
      { role: 'system', content: expect.stringMatching(/^分類してください\n\n.*日本語/) },
      { role: 'user', content: '衣装の相談' },
    ]);
    const format = sent?.input.response_format as { type: string; json_schema: { type: string } };
    expect(format.type).toBe('json_schema');
    expect(format.json_schema.type).toBe('object');
  });
});

describe('--workers-ai デモの設定', () => {
  // コメントと末尾カンマを除いて読む
  const read = (path: string) =>
    JSON.parse(
      readFileSync(path, 'utf8')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/,(\s*[}\]])/g, '$1'),
    ) as Record<string, unknown>;

  it('通常のローカル設定に Workers AI の束縛を足しただけである', () => {
    const { ai, ...rest } = read('cloudflare/wrangler.workers-ai.jsonc');
    expect(ai).toEqual({ binding: 'AI', remote: true });
    expect(rest).toEqual(read('cloudflare/wrangler.jsonc'));
  });

  it('本番は Workers AI を AI として束縛する', () => {
    expect(read('wrangler.jsonc').ai).toEqual({ binding: 'AI' });
  });
});
