---
name: issue-new
description: にこまるの GitHub Issue を、チームの決まり（docs/Issueの立て方.md）どおりに立てて本人を担当者にする。「Issueを立てて」「Issueにして」「子Issueに分けて」「/issue-new」で使う。
---

# Issue を立てる

決まりの正本は [docs/Issueの立て方.md](../../../docs/Issueの立て方.md) と [AGENTS.md](../../../AGENTS.md) の「Issue の担当者設定」。ここはその手順化。

## 1. 重複を確かめる

```bash
gh issue list --state all --search "<キーワード>" --limit 20
```

同じものがあれば立てずに番号を伝えて終える。

## 2. 形式と大きさを決める

| 形式              | 使うとき                                   | ラベル |
| ----------------- | ------------------------------------------ | ------ |
| 作業              | PR 1本・2日以内で終わる                    | なし   |
| まとめ（親Issue） | PR が2本以上・2日を超える。子Issueに分ける | `epic` |
| 不具合            | 同じ操作で誰でも再現できる                 | `bug`  |

- タイトルは「〜する」で終わる30字前後（不具合は「どこで・何が起きるか」）。
- 終わりの条件は3つまで。4つ以上なら「まとめ」にして子Issueに分ける。
- 長い背景・手順は `docs/` に書き、本文にはリンクだけ置く。
- 秘密の値・個人情報・招待URLは書かない。

## 3. 本文を書く（見出しはフォームと完全に同じにする）

Issue整理のワークフロー（`.github/workflows/issue-triage.yml`）が `### 見出し` を読んでラベルと「待ち」を付ける。見出しを変えない。空欄は `_No response_`。

作業:

```markdown
### なぜやるか

<1〜2行>

### 終わりの条件（3つまで）

- [ ] <他の人が判定できる形で>

### 先に終わっている必要があるIssue

<#12 のように。無ければ _No response_>

### 種類

<コード | 資料 | 手作業（管理画面などの操作）>

### Agent AI

<Agent AI不要 | Codex使用可>

### 手がかり

<関係するファイル・画面・docs へのリンク>

### 大きさの確認

- [x] PR 1本・2日以内で終わる大きさにした
```

まとめ（親Issue）: `### ゴール` / `### 分け方の予定`（1行1つ「〜する」）/ `### 期限`。
不具合: `### 再現手順`（操作前の状態・操作・実際の結果）/ `### 期待する結果` / `### 環境` / `### 画像・ログ`。

## 4. 担当者を決めて作る

本人のアカウント: 環境変数 `NICOMARU_GH_USER` があればそれ、無ければ `gh api user --jq .login`。ユーザーが別のアカウントを指定したらそれを使う。

```bash
gh issue create --title "<title>" --body-file <本文ファイル> --assignee "<本人>" [--label epic|bug]
gh issue view <番号> --json assignees --jq '[.assignees[].login]'
```

作成後、Assignees が本人だけであることを確かめる。

### 子Issue（sub-issue）は担当者なしで作る

メンバーが自分で担当を取るため `--assignee` を付けない。作ったら親に結び付ける:

```bash
gh api "repos/{owner}/{repo}/issues/<親番号>/sub_issues" \
  -F sub_issue_id="$(gh api "repos/{owner}/{repo}/issues/<子番号>" --jq .id)"
```

## 5. 報告

番号・URL・担当者を1行で返す。続けて着手するよう頼まれていれば `/issue-start` に進む。
