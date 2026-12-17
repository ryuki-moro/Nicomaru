import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { encryptPii } from '../../src/lib/crypto.ts';
import { seedDemoFixtures } from '../../scripts/d1-demo-fixtures.mjs';

// デモの模擬データ（seedDemoFixtures）を流したあとも空でよい表と、その理由。
// ここにない表が空なら、マイグレーションで足した表のデモデータ追加漏れとしてテストを落とす。
const EMPTY_ALLOWED = {
  // ログイン・認証の実行時にできる
  session: 'ログインしたときにできる',
  verification: 'メール確認・パスワード再設定のときにできる',
  rateLimit: '認証の回数制限で実行時にできる',
  app_auth_limits: 'ログイン失敗の回数制限で実行時にできる',
  case_invitations: '招待を送ったときにできる（デモの新郎新婦は登録済み）',
  // 通知・送信の実行時にできる
  notifications: '通知の生成バッチでできる',
  notification_logs: '通知を送ったときにできる',
  notification_quota_counters: '通知の送信上限を数えるときにできる',
  local_mailbox: '手元でメールを送ったときにできる',
  communication_logs: '連絡の送信時にできる',
  // ログ・監視・バッチの実行時にできる
  audit_logs: '操作したときにできる',
  case_audit: '案件を操作したときにできる',
  batch_runs: '定期バッチを流したときにできる',
  usage_snapshots: '使用量の集計バッチでできる',
  system_alerts: '監視が異常を見つけたときにできる',
  risk_score_snapshots: 'リスク判定のバッチでできる',
  ai_jobs: 'AI の処理を頼んだときにできる',
  ai_conversations: '新郎新婦がAIに質問したときにできる（画面は #813）',
  ai_messages: '新郎新婦がAIに質問したときにできる（画面は #813）',
  ai_worker_heartbeats: 'AI ワーカーが動いたときにできる',
  storage_files: 'ファイルをアップロードしたときにできる',
  // 画面で操作して作るもので、デモではまだ用意していない
  case_guest_forms: '招待客の入力フォームを作ったときにできる',
  case_guest_tags: '招待客にタグを付けたときにできる',
  case_guest_tag_links: '招待客にタグを付けたときにできる',
  follow_logs: 'フォローを記録したときにできる',
  meeting_notes: '打ち合わせのメモを書いたときにできる',
  meeting_sheets: '打ち合わせシートを作ったときにできる',
};

let platform;
before(async () => {
  process.env.NICOMARU_DB = 'd1-local';
  process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  platform = await getPlatformProxy({ configPath: 'cloudflare/wrangler.jsonc', persist: false });
  const db = platform.env.DB;
  for (const file of (await readdir('cloudflare/migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const sql = await readFile(`cloudflare/migrations/${file}`, 'utf8');
    await db.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  await seedDemoFixtures(db, encryptPii, 'demo-password', platform.env.FILES);
});
after(async () => {
  await platform?.dispose();
});

test('デモの模擬データ: 許可リストにない表は、シード投入後に1行以上ある', async () => {
  const db = platform.env.DB;
  const { results } = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name",
    )
    .all();
  const tables = results.map((r) => r.name);
  const empty = [];
  for (const name of tables) {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).first();
    if (row.n === 0) empty.push(name);
  }

  const missing = empty.filter((name) => !(name in EMPTY_ALLOWED));
  assert.deepEqual(
    missing,
    [],
    `デモの模擬データが入っていない表: ${missing.join(', ')}。scripts/d1-demo-fixtures.mjs に足すか、実行時にできる表なら EMPTY_ALLOWED に理由つきで足す`,
  );
  const stale = Object.keys(EMPTY_ALLOWED).filter((name) => !empty.includes(name));
  assert.deepEqual(
    stale,
    [],
    `EMPTY_ALLOWED にあるが空でない（または存在しない）表。許可リストから外す: ${stale.join(', ')}`,
  );
});
