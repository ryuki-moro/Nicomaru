# nicomaru の作業ルール

@AGENTS.md

- 本番環境を変更する際は、必ずデモ環境（`npm run demo`）も同じように更新する。

## 作業の流れ（Issue → ブランチ → PR）

チームの手順（[開発のはじめかた](docs/開発のはじめかた.md)・[Issueの立て方](docs/Issueの立て方.md)）を、次のスキルで行う。

| 場面                               | スキル         |
| ---------------------------------- | -------------- |
| Issue を立てる・子Issueに分ける    | `/issue-new`   |
| Issue に着手する（担当・ブランチ） | `/issue-start` |
| 作業が終わった（検証・PR）         | `/pr`          |

- 「#12 をやって」と頼まれたら、`/issue-start` → 実装 → `/pr` まで続けて行う。作業が終わり検証が通ったら、頼まれなくても PR を出す。
- `main` で直接作業しない。マージは CI（verify・e2e・security）が通ると自動で行われるので、`gh pr merge` はしない。
- 依頼に Issue が無いコード変更は、着手前に `/issue-new` で Issue を立てる（誤字や1行の修正などはユーザーに確かめてよい）。

## superpowers のスキル

作業では superpowers のスキルを必ず使う。次の場面になったら、返答や作業の前にそのスキルを開いて従う。

| 場面                                  | スキル                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| 機能の追加・挙動の変更を始める前      | `superpowers:brainstorming` → `superpowers:writing-plans`                                 |
| 計画を実装する                        | `superpowers:subagent-driven-development`（サブエージェントが無ければ `executing-plans`） |
| コードを書く                          | `superpowers:test-driven-development`                                                     |
| 不具合・テストの失敗                  | `superpowers:systematic-debugging`                                                        |
| 独立した作業が2つ以上ある             | `superpowers:dispatching-parallel-agents`                                                 |
| レビューの指摘を受けた                | `superpowers:receiving-code-review`                                                       |
| 完了と言う・コミットする・PR を出す前 | `superpowers:verification-before-completion`                                              |

- 役割が重なるものは、このファイルの手順に従う。作業場所（`using-git-worktrees`）は `/issue-start`、レビュー依頼（`requesting-code-review`）は `pr-reviewer`、作業の統合（`finishing-a-development-branch`）は `/pr` で行い、手元で `main` にマージしない。
- superpowers のスキルが使えないときは、作業を始める前に、[Claude Codeで開発する](docs/Claude%20Codeで開発する.md) の「準備」4 のコマンドを実行するようユーザーに頼む。

## 品質の基準

- 完了と言う前に、Issue の「終わりの条件」を1つずつ照合し、コマンドを実行して確かめる。未確認のものは「未確認」と書く。
- 検証コマンド: `npm run format:check` / `npm run lint` / `npm run typecheck` / `npm test`。D1（`src/lib/d1/`・`cloudflare/migrations/`）を変えたら `npm run test:d1`。画面を変えたら `npm run demo`（<http://127.0.0.1:3105/login>、空欄のままログイン）で開いて確かめる。
- 差分が50行を超えるか、認証・権限・削除・秘密情報に関わるときは、PR の前に `pr-reviewer` エージェントでレビューする。
- `.env*`・`.dev.vars` の中身は読まない・書かない・コミットしない。
- 報告は日本語で、最初の1文に結論、続けて変更点と実行した検証コマンドの合否を書く。
