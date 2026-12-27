import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ログイン・登録・招待回答ではブラウザの自動入力（メール・パスワード・
// 住所など）を使う欄があるが、自動入力された欄の色は指定されておらず、
// ブラウザ標準の薄い青〜黄色のまま白地の入力欄の中で浮いて見えた。
// 自動入力後も通常の入力欄と同じ白地・文字色にそろえる。

describe('自動入力された入力欄の色', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('自動入力後も白地と通常の文字色を保つ', () => {
    const rule = css.match(/\.field:-webkit-autofill[^{]*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('-webkit-box-shadow: 0 0 0 1000px #ffffff inset');
    expect(rule?.[1]).toContain('-webkit-text-fill-color: #2c2c2a');
  });
});
