# やることにPDFを付ける（#875）設計

## なぜ

デモの「当日の進行表の確認」は「チャットでお送りしたPDF」を前提にしているが、チャットに付けられるのはアプリ内の項目だけで、プランナーがPDFを渡す手段がない。新郎新婦がアプリだけで進行表を確認できるようにする。

## 目標・範囲外

- 目標: プランナーがやること1件にPDFを1つ付ける・差し替える・外す。新郎新婦はやることの詳細画面から開く。案件の外には見えない。
- 範囲外: チャットへのファイル添付、見積書（#733）、PDF以外の形式、新郎新婦への通知、テンプレートへの添付。

## 検討した作り方

1. **やることに列を1つ足す（採用）**: `case_tasks.attachment_file_id` → `storage_files`。既存の置き場・ダウンロード経路・容量上限・案件削除がそのまま効く。1件1つという条件も列で表せる。
2. チャットのメッセージにファイルを付ける: やることの画面から辿れず、チャットの参照の仕組み（項目のみ）を広げる必要があり大きい。
3. 別テーブル `task_attachments`: 複数添付には向くが、今は1つで足りるので過剰。

## 作り

- マイグレーション `0044_task_attachment.sql`: `ALTER TABLE case_tasks ADD COLUMN attachment_file_id TEXT REFERENCES storage_files(id)`。
- `src/lib/d1/files.ts`
  - `attachTaskPdf`: プランナー・管理者のみ。案件の `scope`・未アーカイブ・案件の容量上限をINSERTの条件で確かめ、R2 へ保存し、`case_tasks.attachment_file_id` を差し替える（前の値が変わっていたら競合として新しい方を消す）。古いPDFは `removeReplacedFile` で消す。やることの `version` は上げない（新郎新婦の入力中フォームを競合させないため）。
  - `detachTaskPdf`: 列を NULL にして実体を消す。
  - `downloadFile`: 「やることに付いているPDF」も、案件の `scope` に入る人なら開けるようにする。
- `submitTask`: 提出に使えるファイルを新郎新婦がアップロードしたものに限る（プランナーのPDFを提出物として出せないように）。
- 案件の削除（`case-purge.ts`）: `storage_files` を消す前に `attachment_file_id` を NULL にする（外部キー）。
- API `POST/DELETE /api/cases/{caseId}/tasks/{taskId}/attachment`: multipart で PDF を受ける。拡張子 `.pdf`・MIME `application/pdf`・先頭が `%PDF-`・5MB 以内を確かめる。
- 画面
  - プランナー（案件詳細のやること一覧）: 行の「変更」に「PDFを付ける／差し替える」「PDFを外す」。付いているPDFはやることの名前の下に開くボタンで出す。
  - 新郎新婦（やることの詳細）: 説明の下にPDFを開くボタン。ファイルを開くボタンはスタッフの提出物画面のものを共通部品に移して使う。
- デモ: 「当日の進行表の確認」に `demo/files/day-schedule.pdf`（表示名「当日の進行表.pdf」）を付け、説明を「下の当日の進行表（PDF）をご確認ください」に直す。`DEMO_DATA_VERSION` を上げる。

## 作り手に任せること

文言の細部、テストの分け方。
