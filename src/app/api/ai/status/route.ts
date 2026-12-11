/**
 * GET /api/ai/status — AI補助が使える状態かを返す（表6-6、Phase 3）。
 *
 * 正本: 基本設計書 7-1／7-3 (3)。
 *
 *   「生成エンジンが使えないときは該当機能を『利用不可』と表示し、手動運用にフォールバックする
 *     （他機能の利用に影響を与えない）」
 *   「7-1 の『利用不可』表示は、Workers AI の束縛（binding）が無い環境で出す」
 *
 * 画面（Server Component）は aiAssistStatus() を直接呼べるので、
 * このAPIは「依頼ボタンを押す前にクライアント側で状態を取り直す」用途に絞る。
 */
import { ok, route } from '@/lib/api/route';
import { requireAppUser } from '@/lib/auth/session';
import { aiAssistStatus } from '@/lib/d1/ai';
import { localDB } from '@/lib/d1/runtime';
export const runtime = 'nodejs';
export const GET = route(async () => {
  // couple も 9-7（Phase 3拡張）で使うため staff に限定しない。
  // 返すのは可否だけで、案件データは含まない。
  await requireAppUser();
  return ok(await aiAssistStatus(await localDB()));
});
