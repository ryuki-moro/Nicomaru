# プロジェクトのルール

## 回答言語

通常のユーザーへの回答、説明、質問、レビュー、変更点と検証結果は日本語で記述する。
ユーザーが別の言語を明示した場合は、その指定を優先する。
コード、コマンド、ファイル名、識別子、API名、引用したエラー文は原表記を保つ。

## Issue の担当者設定

- 新規 Issue を登録するときは、ユーザー本人の GitHub アカウントを Assignees に設定（assign）して作成する。
- 既存 Issue に着手する前に、必ず Assignees を確認する。ユーザー本人以外が1人でも assign されている Issue には手を付けず、担当者の変更・追加も行わない。ユーザー本人と別のユーザーが両方 assign されている場合も対象外とする。
- 未割当の Issue はユーザー本人を assign してから着手する。ユーザー本人のみが assign されている Issue は、その割当を維持して進める。
- ユーザー本人のアカウントは、ユーザーの指定または連携済み GitHub のプロフィールで確認する。作業に使用する認証アカウントが本人と一致するとは限らないため、認証アカウントを無条件に担当者にしない。
- 作成・割当後は Issue の Assignees を取得し、ユーザー本人のみが assign されていることを確認してから作業を開始する。
- 例外: 大きな Issue を分割して作る子 Issue（sub-issue）は、担当者なしで作成する。メンバーが自分で担当を取るため。
- 例外: Issue の整理（本文・タイトルの書き換え、ラベル・マイルストーン・親子・依存関係の設定、将来候補や統合済みのクローズ）は「着手」に含めず、担当者を変えない。ただし、ユーザー本人以外が assign されている Issue は整理の対象にもしない。
- Issue の書き方・分け方は [Issueの立て方](docs/Issueの立て方.md) に従う。

GitHub CLI で登録する場合（`<user-login>` は確認済みのユーザー本人のアカウント名）:

```bash
gh issue create --title "<title>" --body "<body>" --assignee "<user-login>"
gh issue view <issue-number> --json assignees
```

既存 Issue は先に担当者を確認し、本人以外が assign されていない場合のみ割り当てる:

```bash
gh issue view <issue-number> --json assignees
# 本人以外が assign されている場合は、ここで対象の Issue の作業を終了する。
gh issue edit <issue-number> --add-assignee "<user-login>"
gh issue view <issue-number> --json assignees
```

チーム向けの操作手順は [開発のはじめかた](docs/開発のはじめかた.md) の「ステップ1」を参照する。

## Coding rules

1. Ask before adding code for unlikely edge cases: say what it fixes, how likely it is, and how many lines it costs.
2. Validate outside data once at the entry point, then trust the types everywhere else.
3. Inline one-time logic. Skip try/catch unless the failure is real and you can handle it.
4. Keep functions whole unless splitting makes them reused or easier to read.
5. Cut any label or explainer text the UI doesn't need. If it breaks without them, fix the layout.
6. Ship a change only if it is better for users, developers and agents, and breaks nothing.
