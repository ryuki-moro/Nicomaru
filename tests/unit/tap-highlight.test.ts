import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// スマホでボタンやリンクを押した瞬間に一瞬光る色は、指定がどこにも無く
// ブラウザ標準の灰色〜青のままだった。スマートフォン縦画面での操作性を
// 最優先とする画面なのに、押した反応の色だけブランド色と食い違っていたため、
// ブランド色（primary #B53B65）の薄い色にそろえる。押したことが分かる反応自体は残す。

describe('スマホで押した瞬間の色', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('タップ時の光る色をブランド色の薄い色にそろえる', () => {
    const rule = css.match(/\n {2}html \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('-webkit-tap-highlight-color: rgb(181 59 101 / 0.15)');
  });
});
