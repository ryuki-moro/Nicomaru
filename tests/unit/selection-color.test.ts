import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 文字を選んだとき（コピーや読み直し）の色は、指定がどこにも無くブラウザ標準の青のままだった。
// 画面の色はピンク系のブランド色でそろっているため、選択色だけ青だと浮いて見える。
// 見出しの背景にも使っている薄いピンクにそろえ、文字色は通常どおり読みやすく保つ。

describe('文字を選んだときの色', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('選択色をブランドの薄いピンクにそろえる', () => {
    const rule = css.match(/\n {2}::selection \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('bg-hero-bg');
    expect(rule?.[1]).toContain('text-text-primary');
  });
});
