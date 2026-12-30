import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ボタンや折りたたみの見出しを続けて押すと文字が選択されて反転し、
// 押せたのか分かりにくかった。指定は3D表示のボタン1か所だけで
// 画面ごとに割れていたため、全画面でそろえる。

describe('ボタンと折りたたみ見出しの文字選択', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('押すための文字は選択されない', () => {
    const rule = css.match(/\n {2}button,\n {2}summary \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('-webkit-user-select: none;');
    expect(rule?.[1]).toContain('user-select: none;');
  });
});
