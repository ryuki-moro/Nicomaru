/**
 * AIジョブの進行をクライアント側で追う（Phase 3、機能9-1〜9-5）。
 *
 * 正本: 基本設計書 7-3。
 *
 *   「推論はバックグラウンドの非同期処理とし、画面操作をブロックしない。
 *     生成結果の目安は数分以内（画面応答性能には含めない）」
 *
 * 依頼した直後に結果を待たせない代わりに、開いている間だけ様子を見に行く。
 * 画面を閉じても処理は続き、次に開いたときにサーバー側の状態がそのまま出る。
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { AiJobStatus } from '@/lib/ai/assist';
import { api } from '@/lib/api/client';
import { publicDemoLogin } from '@/lib/d1/mode';

export interface AiJobView {
  id: string;
  status: AiJobStatus;
  output: unknown;
  reviewed_output: unknown;
  error_message: string | null;
  /** 取得した時点でAIワーカーが使えるか（GET /api/ai/jobs/{id} が付ける） */
  ai_available?: boolean;
}

/** npm run demo だけは発表の待ち時間を詰めるため0.5秒（同じPC内なので負荷は問題にならない）。 */
const POLL_INTERVAL_MS = publicDemoLogin() ? 500 : 5_000;
/**
 * 打ち切りまでの回数。4分ぶん（5秒なら48回）。
 * 7-3 の「目安は数分以内」を超えたら、待ち続けるより開き直してもらったほうがよい。
 * 打ち切っても処理は続いているので、結果が消えるわけではない。
 */
const MAX_POLLS = 240_000 / POLL_INTERVAL_MS;

function isPending(status: AiJobStatus): boolean {
  return status === 'queued' || status === 'processing';
}

/**
 * aiAvailable: 画面を開いた時点でAIが使えるか。依頼中のジョブがあるのに使えないときは、
 * 待たずに unavailable を返して問い合わせを止める。取得のたびにサーバーの判定で更新する。
 */
export function useAiJob(initial: AiJobView | null, aiAvailable = true) {
  const [job, setJob] = useState<AiJobView | null>(initial);
  const [available, setAvailable] = useState(aiAvailable);
  const [timedOut, setTimedOut] = useState(false);
  const polls = useRef(0);

  // 依存は id と status だけにする。job そのものを見ると、
  // 取得のたびに新しいオブジェクトが入って interval を張り直すことになる。
  const jobId = job?.id;
  const status = job?.status;
  const unavailable = !available && status !== undefined && isPending(status);

  useEffect(() => {
    if (!jobId || !status || !isPending(status) || unavailable) return undefined;

    let cancelled = false;
    const timer = setInterval(async () => {
      if (polls.current >= MAX_POLLS) {
        clearInterval(timer);
        setTimedOut(true);
        return;
      }
      polls.current += 1;
      try {
        const next = await api.get<AiJobView>(`/api/ai/jobs/${jobId}`);
        if (!cancelled) {
          setJob(next);
          setAvailable(next.ai_available ?? true);
        }
      } catch {
        // 一時的な通信断で表示を壊さない。次の周期で取り直す。
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [jobId, status, unavailable]);

  /** 新しく依頼したジョブに差し替える。打ち切りカウンタも戻す。 */
  const track = useCallback((next: AiJobView) => {
    polls.current = 0;
    setTimedOut(false);
    setAvailable(true);
    setJob(next);
  }, []);

  return { job, track, setJob, timedOut, unavailable };
}
