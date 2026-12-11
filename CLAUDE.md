@AGENTS.md

# nicomaru の作業ルール（Claude Code 向け）

## 検査（CI と同じ順）

- `npm run lint` → `npm run format:check` → `npm run typecheck` → `npm test` → `npm run test:d1`
- 画面の結合テストは `npm run dev:d1`（127.0.0.1:3104）を起動してから `npm run test:d1:browser`

## 推測できない構成

- DB は Cloudflare D1（`cloudflare/migrations/`）。Supabase と LINE 連携は撤去済みなので戻さない
- 実行モードは `NICOMARU_DB`（`d1` / `d1-local`）で切り替える。判定は `src/lib/d1/mode.ts` に集約
- 一覧・検索・集計は `src/lib/services/` に置き、画面と API で重複させない

## 禁止

- 本番環境を変更する際は、必ずデモ環境（`npm run demo`）も同じように更新する
- `main` に直接 commit / push しない（PR 経由。main 向け PR は必須チェック通過で自動マージされる）
- 適用済みのマイグレーションを書き換えない。変更は新しい番号のファイルで足す
- 本番への配備・本番 D1 の操作はしない（Cloudflare 側が自動で配備する）
- 秘密値・実在の個人情報・招待 URL をコード・テスト・コミット・PR に書かない

禁止事項の一部は `.claude/hooks/guard.mjs` が機械的に止める。
