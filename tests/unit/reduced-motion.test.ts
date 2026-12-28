import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 端末で「視差効果を減らす」が選ばれている人には、スクロール（lib/motion）と
// 読み込み表示（motion-safe / motion-reduce）は止めているのに、ボタンや
// 折りたたみの矢印などの CSS の動きだけが残っていた。全画面でそろえる。

describe('視差効果を減らす設定', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('CSSの動きをほぼ止める', () => {
    const rule = css.match(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\*,\s*::before,\s*::after \{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('transition-duration: 0.01ms !important');
    expect(rule?.[1]).toContain('animation-duration: 0.01ms !important');
    expect(rule?.[1]).toContain('animation-iteration-count: 1 !important');
  });
});
