/**
 * Cloudflare Workers AI を呼ぶ（7-6 生成エンジンのクラウド版）。
 *
 * 出力スキーマを response_format（JSON Mode）で渡し、返ってきたJSONを呼び出し側で zod 検証する。
 * 応答は {response} 形式と OpenAI 互換の {choices[0].message.content} 形式の両方がありうる。
 */
import { buildInput, outputFormat, type PromptJobInput } from './prompt';
import type { AiJobType } from './schemas';

/**
 * 既定モデル。2026-12 に全 job_type の実プロンプトで比較し、スキーマ適合と日本語の質で選んだ。
 * llama-3.3-70b は下書きが英語まじりになり、打ち合わせメモからの起票が空になった。
 */
export const WORKERS_AI_DEFAULT_MODEL = '@cf/openai/gpt-oss-120b';

const JAPANESE_ONLY = '出力の文章はすべて日本語で書いてください（固有名詞や指定された値を除く）。';

/** env.AI のうち使う部分だけ（テストで差し替えやすくする） */
export interface WorkersAiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

/**
 * 過去のテンプレートの model_name には、ローカルLLM（Ollama）を使っていた頃の名前が残っている。
 * Workers AI のモデル名（@cf/・@hf/）のときだけ採用し、それ以外は既定モデルにする。
 */
export function workersAiModel(templateModel: string | null | undefined): string {
  return templateModel && /^@(cf|hf)\//.test(templateModel)
    ? templateModel
    : WORKERS_AI_DEFAULT_MODEL;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error('Workers AI の出力がJSONとして読めませんでした');
  }
}

/** 応答から生成結果（JSON）を取り出す */
export function readWorkersAiResult(result: unknown): unknown {
  const body = (result ?? {}) as {
    response?: unknown;
    choices?: { message?: { content?: unknown } }[];
  };
  const content = body.response ?? body.choices?.[0]?.message?.content;
  if (content == null || content === '') throw new Error('Workers AI の応答が空でした');
  return parseJson(content);
}

export async function callWorkersAi(
  ai: WorkersAiBinding,
  model: string,
  jobType: AiJobType,
  prompt: string,
  input: PromptJobInput | null | undefined,
): Promise<unknown> {
  const result = await ai.run(model, {
    messages: [
      // 汎用モデルは英語で書き出すことがあるため、日本語で返すよう明示する
      { role: 'system', content: `${prompt}\n\n${JAPANESE_ONLY}` },
      { role: 'user', content: buildInput(input) },
    ],
    response_format: { type: 'json_schema', json_schema: outputFormat(jobType) },
    temperature: 0.2,
    max_tokens: 2048,
  });
  return readWorkersAiResult(result);
}
