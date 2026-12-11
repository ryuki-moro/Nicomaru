/**
 * LLM へ渡すプロンプト入力と出力スキーマの組み立て（7-6）。
 * ローカルワーカー（worker/ai-worker.ts）とアプリ内の Workers AI 実行（src/lib/d1/aiRunner.ts）で共用する。
 */
import { z } from 'zod';

import { AI_OUTPUT_SCHEMAS, type AiJobType } from './schemas';

export interface PromptJobInput {
  text?: string;
  params?: Record<string, unknown>;
}

/** 出力スキーマを JSON Schema にした形（Ollama の format／Workers AI の response_format に渡す） */
export function outputFormat(jobType: AiJobType): Record<string, unknown> {
  const schema: Record<string, unknown> = z.toJSONSchema(AI_OUTPUT_SCHEMAS[jobType], {
    io: 'output',
  });
  delete schema.$schema;
  return schema;
}

/**
 * 7-4「LLMへの入力は処理に必要な最小限の項目に限定する」。
 * input_ref.text（マスク済み）とパラメータだけを渡し、参照先の本文を勝手に読みにいかない。
 */
export function buildInput(input: PromptJobInput | null | undefined): string {
  const parts: string[] = [];
  if (input?.text) parts.push(input.text);
  if (input?.params && Object.keys(input.params).length > 0) {
    parts.push(`パラメータ: ${JSON.stringify(input.params)}`);
  }
  return parts.join('\n\n');
}
