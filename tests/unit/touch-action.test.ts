import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 押せる要素にはタッチ操作の指定が無く、スマホで続けて押すと
// ダブルタップ拡大と判定されて画面が拡大することがあった。
// 拡大自体はピンチで残し、押せる要素だけダブルタップ拡大を止める。

describe('押せる要素のタッチ操作', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('リンク・ボタン・折りたたみ・選択欄でダブルタップ拡大を止める', () => {
    const rule = css.match(/\n {2}a,\n {2}button,\n {2}summary,\n {2}select \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('touch-action: manipulation');
  });
});
