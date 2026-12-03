# CSV不備チェック評価素材（Issue #151・レビュー前案）

## 対象版と根拠

- GitHub の最新 main: e3d3da3dadca8b77b0e73767aed5a98018734b7d（2026-12-01）。ローカル fetch は DNS 解決失敗のため未確認。
- ルール実装: src/lib/ai/defectCheck.ts（blob 8ea65cd829d3256adb7fea38ded3b33da79434de）
- 既存仕様フィクスチャ: tests/unit/defectCheck.test.ts（blob 25cfb6ae3bd7bac014e77fff127cd32ef52079d3）
- 列設定は宿題テンプレート単位で渡される。今回の模擬スキーマは既存テストと同じ：氏名（必須）、ふりがな（任意）、郵便番号（必須、^\d{3}-?\d{4}$）、住所（必須）、uniqueBy=[氏名]、maxRows=5。

## 素材一覧

| CSV                            | 内容                     | 期待指摘                                 |
| ------------------------------ | ------------------------ | ---------------------------------------- |
| 01-normal.csv                  | 正常1行                  | 指摘なし                                 |
| 02-required-column-missing.csv | 住所列欠落               | row 0 / 住所 / missing                   |
| 03-required-value-empty.csv    | 住所値が空               | row 1 / 住所 / missing                   |
| 04-format-invalid.csv          | 郵便番号10桁             | row 1 / 郵便番号 / inconsistent_notation |
| 05-duplicate.csv               | 氏名が1行目と3行目で重複 | row 3 / 氏名 / duplicate                 |
| 06-row-limit-exceeded.csv      | 6行（上限5行）           | row 0 / 空列 / duplicate                 |

期待指摘.csvには発生する指摘だけを記載。正常素材は指摘なし。行番号はヘッダー除外の1始まり、ファイル全体の指摘は0。上限超過のtype=duplicateは現行実装・既存テストの挙動を記録している。

全て架空ゲスト・架空住所の試験値であり、実在者情報は含めない。CSVはUTF-8。共通スキーマの設定は評価用で、既存テンプレートを変更するものではない。

## 確認手順と未完了条件

1. 対象commitをローカルで固定し、6 CSVに上記スキーマを適用してルールベースの出力と期待指摘.csvを照合する。
2. LLMの出力は別枠で記録し、LLM未実施なら精度指標を主張しない。
3. **別メンバーの独立確認は未実施。**列定義・指摘箇所/種類/根拠の確認が必要。
4. ローカルmainへの版反映と実行確認も未実施のため、この案だけでIssue #151を完了・クローズしない。
