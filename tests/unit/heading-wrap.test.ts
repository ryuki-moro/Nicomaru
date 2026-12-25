import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 画面見出し（.page-title 54か所）と節見出し（.section-head 47か所）は、
// スマホ幅で2行になると最後の行に1〜2文字だけ残ることがある。
// 行の長さをそろえる指定はどこにも無かったため、共通クラスで全画面に効かせる。
// 1行に収まる見出しの見た目は変わらない。

describe('見出しの折り返し', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it.each(['.page-title', '.section-head'])('%s で行の長さをそろえる', (selector) => {
    const rule = css.match(new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`));
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('text-wrap: balance');
  });
});
