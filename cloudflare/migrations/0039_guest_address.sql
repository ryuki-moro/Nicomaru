-- ゲストの送付先（郵便番号・住所）。
-- これまで発送先の住所は「ゲストリスト提出（CSV）」でしか集められなかったため、
-- 出欠の回答フォームで回答者本人の送付先も伺う。1回の回答（本人＋同伴者）に1つなので、
-- 本人の行（is_companion=0）にだけ入れ、同伴者の行は NULL のままにする。
-- 氏名などと同じくアプリ側で暗号化して入れる（13-1）。以前の回答は NULL（未回答）として扱う。
ALTER TABLE case_guests ADD COLUMN postal_code TEXT;
ALTER TABLE case_guests ADD COLUMN address TEXT;
