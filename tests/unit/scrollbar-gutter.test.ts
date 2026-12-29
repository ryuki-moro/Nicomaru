import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// PC表示では、縦スクロールバーが出る画面と出ない画面を行き来するたびに
// 本文の幅がバーの分だけ変わり、中央寄せの内容が横にずれていた。
// バーの場所を常に空けておくよう、全画面でそろえる。

describe('スクロールバーの場所', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('バーの場所を常に空けておく', () => {
    const rule = css.match(/\n {2}html \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('scrollbar-gutter: stable;');
  });
});
