import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 下線つきリンクは画面ごとに下線の離れ具合が割れていた（指定なしが大半、
// 一部だけ underline-offset-2 / -4）。日本語の文字に下線が近すぎると
// 読みにくいため、共通の離れ具合をそろえる。個別指定は utilities 層が優先される。

describe('下線の離れ具合', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('リンクと下線つきボタンで文字から少し離す', () => {
    const rule = css.match(/\n {2}a,\n {2}button \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('text-underline-offset: 0.2em');
  });
});
