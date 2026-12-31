import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 読み取り専用の欄（招待URL・ゲスト向け回答URL・変更不可の式場コード）は、
// 編集できる欄と同じ白地だと書き換えられると思って触ってしまうため、
// 背景だけ控えめにして全画面でそろえる。コピーする文字は読みやすいままにする。

describe('読み取り専用の入力欄の見た目', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('背景を控えめにする', () => {
    const rule = css.match(/\.field\[readonly\]\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('bg-field-filled-bg');
  });

  it('選択欄まで当たる :read-only は使わない', () => {
    expect(css).not.toContain('.field:read-only');
  });
});
