---
name: pr
description: にこまるの作業を検証してコミット・push し、PR テンプレートどおりの Pull Request を出す。作業が終わったとき、「PRを出して」「終わった」「/pr」で使う。マージは CI が通ると自動で行われるので手でしない。
---

# 検証して PR を出す

## 1. 前提を確かめる

- いまのブランチが `main` でないこと。`main` なら `/issue-start` の手順でブランチを作り直す。
- 対応する Issue 番号が分かること（ブランチ名 `…/issue-<番号>-…` か、ユーザーの依頼）。無ければ `/issue-new` で立ててから進める。PR 1本で閉じる Issue は1つだけ。
- Issue の「終わりの条件」を1つずつ照合し、満たしていないものがあれば作業に戻る。

## 2. 検証する（全部通るまで PR を出さない）

変えたものに応じて実行し、結果（件数・合否）を控える。

| 変えたもの                                | 実行するコマンド                                                  |
| ----------------------------------------- | ----------------------------------------------------------------- |
| どれでも                                  | `npm run format:check`（落ちたら `npm run format`）               |
| コード                                    | `npm run lint` / `npm run typecheck` / `npm test`                 |
| `src/lib/d1/`・`cloudflare/` の migration | 上に加えて `npm run test:d1`                                      |
| 画面                                      | `npm run demo` で起動し、変えた画面を開いて確かめ、スクショを撮る |

- 本番の挙動を変えたら、デモ環境（`npm run demo`）も同じように更新されているか確かめる（[CLAUDE.md](../../../CLAUDE.md)）。
- テストを消す・弱める・skip にして通すことはしない。
- 差分が50行を超えるか、認証・権限・削除・秘密情報に関わるときは、PR の前に `pr-reviewer` サブエージェントで差分をレビューし、指摘を検討して直す。

## 3. コミットと push

```bash
git add <変えたファイル>          # .env* や作業用フォルダを入れない
git commit -m "<やったことを日本語で> (#<番号>)"
git push -u origin HEAD
```

## 4. PR を作る

本文は [.github/pull_request_template.md](../../../.github/pull_request_template.md) の見出しをそのまま使い、実際に行った確認だけにチェックを付ける。

```markdown
Closes #<番号>

## やったこと

<1〜3行>

## 確かめたこと

- [x] `npm test` / `npm run lint` / `npm run typecheck` / `npm run format:check` が通った（コードを変えたとき）
- [ ] 画面で動きを確かめ、画像を下に貼った（画面を変えたとき）

未実施の確認と理由: <無ければ「なし」>

## AIを使わずに確かめる手順

1. 操作前の状態:
2. 操作:
3. 期待する結果:
```

```bash
gh pr create --base main --title "<Issue のタイトルに合わせた日本語>" --body-file <本文ファイル> --assignee @me
```

- まだ途中なら `--draft` を付ける（下書きは自動マージされない）。
- `gh pr merge` はしない。必須チェック（verify・e2e・security）が通ると自動でマージされ、Issue も閉じる。CI が落ちたら Claude が自動修正する（[docs/Issueの立て方.md](../../../docs/Issueの立て方.md)）。

## 5. 報告

PR の URL と、実行した検証コマンドの合否を1行ずつ返す。
