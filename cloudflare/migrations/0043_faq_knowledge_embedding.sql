-- FAQ一次回答（Issue #326、9-7）の埋め込み検索。資料ごとに Workers AI の埋め込みベクトル（JSON配列）を D1 に持つ。
-- 作成は質問時に NULL の資料だけをまとめて行う。資料の title/body を更新したら NULL に戻す（src/lib/d1/faq.ts）。
-- embedding_model が今のモデルと違う行も作り直す。Vectorize は使わない（docs/FAQ一次回答AI.md）。
ALTER TABLE venue_knowledge ADD COLUMN embedding TEXT;
ALTER TABLE venue_knowledge ADD COLUMN embedding_model TEXT;
