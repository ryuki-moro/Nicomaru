# プロジェクトのルール

## 回答言語

通常の回答・説明・質問・レビュー・変更点と検証結果は日本語で記述する（別言語の指定があれば優先）。コード、コマンド、ファイル名、識別子、API名、引用エラー文は原表記を保つ。

## Issue の担当者設定

GitHub Issue の新規作成・着手・整理時は [github-issue-workflow](.agents/skills/github-issue-workflow/SKILL.md)（および `docs/Issueの立て方.md` / `docs/開発のはじめかた.md`）に従う。

## Coding rules

1. Ask before adding code for unlikely edge cases: say what it fixes, how likely it is, and how many lines it costs.
2. Validate outside data once at the entry point, then trust the types everywhere else.
3. Inline one-time logic. Skip try/catch unless the failure is real and you can handle it.
4. Keep functions whole unless splitting makes them reused or easier to read.
5. Cut any label or explainer text the UI doesn't need. If it breaks without them, fix the layout.
6. Ship a change only if it is better for users, developers and agents, and breaks nothing.
