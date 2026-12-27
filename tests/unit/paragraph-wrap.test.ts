import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 本文（p要素、391か所）は行の折り返し方が指定されておらず、スマホ幅で
// 3行以上になると最後の行に1〜2文字だけ残ることがあった。見出しは
// text-wrap: balance でそろえたが本文は未対応のため、最後の行が
// 短くなりすぎない折り返し方に全画面でそろえる。

describe('本文の折り返し', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('本文の最後の行に数文字だけ残らないようにする', () => {
    const rule = css.match(/\n {2}p \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('text-wrap: pretty');
  });
});
