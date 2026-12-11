# Claude Code で開発する

このリポジトリには、Claude Code（AI のコーディング支援）用の設定が入っています。
clone して `npm install` するだけで、Issue の立て方・担当の付け方・整形・PR の出し方がチームの決まりどおりになります。

## 準備（最初の1回だけ）

1. [開発のはじめかた](開発のはじめかた.md) の「準備」を済ませる（`npm install` まで）。
2. [Claude Code](https://docs.claude.com/ja/docs/claude-code/overview) を入れてログインする。
3. [GitHub CLI](https://cli.github.com/) を入れて、自分のアカウントでログインする。

   ```bash
   gh auth login
   gh api user --jq .login   # 自分のアカウント名が出れば OK
   ```

4. （任意）`gh` のログインと Issue の担当者にしたいアカウントが違う人は、`.claude/settings.local.json`（コミットされない個人設定）に書く。

   ```json
   { "env": { "NICOMARU_GH_USER": "自分のGitHubアカウント名" } }
   ```

リポジトリのフォルダで `claude` を起動すれば使えます。

## 使い方

| やりたいこと                 | Claude への頼み方の例                                     |
| ---------------------------- | --------------------------------------------------------- |
| Issue を立てる               | `/issue-new ログイン失敗時にエラー文を出したい`           |
| 大きい作業を分ける           | `/issue-new #120 を子Issueに分けて`                       |
| Issue に着手する             | `/issue-start 12`（担当者の確認・設定とブランチ作成まで） |
| Issue を最後までやってもらう | `#12 をやって`（着手 → 実装 → 検証 → PR まで続けて行う）  |
| 作業を終えて PR を出す       | `/pr`                                                     |

PR を出したあとは人の操作は要りません。必須チェック（verify・e2e・security）が通ると自動でマージされ、Issue も閉じます。
CI が落ちたら Claude が直してコミットを足します（[Issueの立て方](Issueの立て方.md) の「CIが通ったら自動マージ」）。

## 入っている設定

| ファイル                        | 役割                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------- |
| `CLAUDE.md` / `AGENTS.md`       | 作業の決まり（担当者の付け方・コーディングの約束・品質の基準）                          |
| `.claude/skills/issue-new`      | Issue をフォームと同じ形で立て、本人を担当者にする（子Issueは担当者なし）               |
| `.claude/skills/issue-start`    | 担当者の決まりを確かめて assign し、`main` から `種類/issue-番号-内容` のブランチを作る |
| `.claude/skills/pr`             | 検証 → `(#番号)` 付きコミット → push → テンプレートどおりの PR                          |
| `.claude/agents/pr-reviewer.md` | PR 前に差分を正しさ・権限・秘密情報の観点でレビューする                                 |
| `.claude/hooks/format.mjs`      | Claude が編集したファイルを Prettier で整形する（CI の format:check で落ちないように）  |
| `.claude/hooks/guard.mjs`       | 強制 push・main への push・`--no-verify`・`reset --hard`・手動マージなどを止める        |
| `.claude/hooks/auto-pr.mjs`     | コミットがあるのに PR を出さずに終わろうとしたら、1回だけ止めて PR を出すよう促す       |
| `.claude/settings.json`         | 上のフックの登録と、よく使うコマンドの許可・`.env*` を読まない設定                      |

### 推奨プラグイン

`.claude/settings.json` で次のプラグインを有効にしています。初めて `claude` を起動したとき、マーケットプレイスの追加とインストールを聞かれたら許可してください（`/plugin` からも入れられます）。

| プラグイン                                | 使う場面                                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------- |
| `document-skills@anthropic-agent-skills`  | `docs/` の設計書（.docx）・発表資料（.pptx）・WBS（.xlsx）・PDF の読み書き |
| `frontend-design@claude-plugins-official` | 画面を新しく作る・見た目を整えるとき                                       |

どちらも Anthropic 公式で、hooks を含みません。不具合の調査やテスト駆動の手順が欲しい人は `superpowers@claude-plugins-official` を各自で入れてください（セッション開始時に毎回長い指示を読み込む hook があり、`/pr` の流れと重なる手順もあるため、共有設定では有効にしていません）。

### 個人で変えたいとき

`.claude/settings.local.json`（コミットされない）に書くと、自分だけ上書きできます。

- PR の自動催促を止める: `{ "env": { "NICOMARU_AUTO_PR": "0" } }`
- 推奨プラグインを使わない: `{ "enabledPlugins": { "frontend-design@claude-plugins-official": false } }`
- 自分用のメモ・指示は `CLAUDE.local.md` に書く（これもコミットされない）。
