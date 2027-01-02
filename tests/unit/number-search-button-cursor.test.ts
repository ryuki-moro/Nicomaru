import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 数値欄の右端の上下矢印と、検索欄で文字を入れると出る消去の印は、
// 押せるのにカーソルが文字入力の形のままだと押せると分かりにくい。
// 使える欄では印の上だけ手の形にそろえる。

describe('数値欄・検索欄の印のカーソル', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('数値欄の上下矢印と検索欄の消去の印に当たる', () => {
    expect(css).toContain("input[type='number']:not(:disabled)::-webkit-inner-spin-button");
    expect(css).toContain("input[type='number']:not(:disabled)::-webkit-outer-spin-button");
    expect(css).toContain("input[type='search']:not(:disabled)::-webkit-search-cancel-button");
  });

  it('手の形のカーソルにする', () => {
    const rule = css.match(
      /input\[type='search'\]:not\(:disabled\)::-webkit-search-cancel-button\s*\{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('cursor: pointer');
  });
});
