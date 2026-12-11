---
name: issue-start
description: にこまるの既存 Issue に着手する。担当者の決まりを確かめて本人を assign し、main から作業ブランチを作る。「#12 をやって」「Issue 12 に着手」「/issue-start 12」で使う。
---

# Issue に着手する

決まりの正本は [AGENTS.md](../../../AGENTS.md) の「Issue の担当者設定」。

## 1. Issue を読む

```bash
gh issue view <番号> --json number,title,state,assignees,labels,body
```

次のどれかなら着手せず、理由を1行伝えて終える。

- 閉じている
- **本人以外が1人でも assign されている**（本人と他の人の両方でも対象外。担当の変更・追加もしない）
- `epic` ラベル（親Issue。作業は子Issueで行う）
- `決定待ち` ラベル、または「待ち（blocked by）」が開いている

本人のアカウント: 環境変数 `NICOMARU_GH_USER` があればそれ、無ければ `gh api user --jq .login`。

## 2. 担当者にする

未割当なら本人を assign する。本人だけが assign 済みならそのまま進める。

```bash
gh issue edit <番号> --add-assignee "<本人>"
gh issue view <番号> --json assignees --jq '[.assignees[].login]'   # 本人だけであることを確かめる
```

## 3. ブランチを作る

名前は `種類/issue-番号-内容`（英語かローマ字）。種類は `feature` `fix` `docs` `test` `chore`。

```bash
git fetch origin
git switch -c feature/issue-<番号>-<内容> origin/main
```

作業ツリーに未コミットの変更があるときは、それを持ち込まないよう別の worktree で作る:

```bash
git worktree add .claude/worktrees/issue-<番号> -b feature/issue-<番号>-<内容> origin/main
```

## 4. 進める

- 本文の「終わりの条件」を要件として扱い、1つずつ満たす。範囲外は直さず、必要なら別 Issue を提案する。
- コミットは論理的なまとまりごとに、件名の末尾に `(#番号)` を付ける。
- 終わったら `/pr` の手順で PR まで出す（ユーザーに頼まれなくても、作業が終わり検証が通ったら出す）。
