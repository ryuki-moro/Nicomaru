/**
 * Ollama を呼ぶ（7-6 生成エンジン）。ワーカーと実機確認スクリプト（test:ai:live）で共用する。
 *
 * format に出力スキーマを渡すのは、出力を zod で検証する前提だから（7-6 出力検証）。
 * 自由文で返させると検証がほぼ必ず落ち、リトライを空振りさせる。
 * スキーマを渡さない呼び出しは JSON モードで返させる。
 * Raspberry Pi など遅い機器でも止まり続けないよう、推論は180秒で打ち切る。
 */
export async function callOllama(
  model: string,
  prompt: string,
  input: string,
  format: Record<string, unknown> | 'json' = 'json',
  extraHeaders: Record<string, string> = {},
): Promise<unknown> {
  const endpoint = (process.env.OLLAMA_ENDPOINT ?? 'http://localhost:11434').replace(/\/$/, '');
  const apiKey = process.env.OLLAMA_API_KEY;
  const response = await fetch(`${endpoint}/api/generate`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      ...extraHeaders,
    },
    signal: AbortSignal.timeout(180_000),
    body: JSON.stringify({
      model,
      prompt: `${prompt}\n\n---\n${input}`,
      format,
      stream: false,
      think: false,
      ...(process.env.OLLAMA_KEEP_ALIVE ? { keep_alive: process.env.OLLAMA_KEEP_ALIVE } : {}),
      options: { temperature: 0.2 },
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama がエラーを返しました: ${response.status}`);
  }
  const body = (await response.json()) as { response?: string };
  if (!body.response) throw new Error('Ollama の応答が空でした');

  try {
    return JSON.parse(body.response);
  } catch {
    throw new Error('Ollama の出力がJSONとして読めませんでした');
  }
}
