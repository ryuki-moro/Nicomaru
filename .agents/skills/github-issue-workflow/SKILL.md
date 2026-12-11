---
name: github-issue-workflow
description: GitHub Issue の新規作成・着手・整理時の担当者（Assignee）ルールと gh CLI 手順。GitHub Issue を扱う作業時に必ず使用する。
---

# GitHub Issue の担当者設定

- 新規 Issue を登録するときは、ユーザー本人の GitHub アカウントを Assignees に設定（assign）して作成する。
- 既存 Issue に着手する前に、必ず Assignees を確認する。ユーザー本人以外が1人でも assign されている Issue には手を付けず、担当者の変更・追加も行わない。ユーザー本人と別のユーザーが両方 assign されている場合も対象外とする。
- 未割当の Issue はユーザー本人を assign してから着手する。ユーザー本人のみが assign されている Issue は、その割当を維持して進める。
- ユーザー本人のアカウントは、ユーザーの指定または連携済み GitHub のプロフィールで確認する。作業に使用する認証アカウントが本人と一致するとは限らないため、認証アカウントを無条件に担当者にしない。
- 作成・割当後は Issue の Assignees を取得し、ユーザー本人のみが assign されていることを確認してから作業を開始する。
- 例外: 大きな Issue を分割して作る子 Issue（sub-issue）は、担当者なしで作成する。メンバーが自分で担当を取るため。
- 例外: Issue の整理（本文・タイトルの書き換え、ラベル・マイルストーン・親子・依存関係の設定、将来候補や統合済みのクローズ）は「着手」に含めず、担当者を変えない。ただし、ユーザー本人以外が assign されている Issue は整理の対象にもしない。
- Issue の書き方・分け方は `docs/Issueの立て方.md` に従う。
- チーム向けの操作手順は `docs/開発のはじめかた.md` の「ステップ1」を参照する。

## GitHub CLI 手順

`<user-login>` は確認済みのユーザー本人のアカウント名に置き換える。

新規登録:

```bash
gh issue create --title "<title>" --body "<body>" --assignee "<user-login>"
gh issue view <issue-number> --json assignees
```

既存 Issue（本人以外が assign されていない場合のみ割り当て）:

```bash
gh issue view <issue-number> --json assignees
# 本人以外が assign されている場合は、ここで対象の Issue の作業を終了する。
gh issue edit <issue-number> --add-assignee "<user-login>"
gh issue view <issue-number> --json assignees
```
