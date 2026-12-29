import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 入力欄で文字を打つ位置を示す縦線（キャレット）の色に指定が無く、
// ブラウザ標準の黒のままだった。フォーカス時の枠や選択色はブランド色に
// そろえてあるため、入力欄のキャレットもブランド色にそろえる。

describe('入力欄のキャレットの色', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('共通の入力欄ではブランド色にする', () => {
    const rule = css.match(/\n {2}\.field \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('caret-primary');
  });
});
