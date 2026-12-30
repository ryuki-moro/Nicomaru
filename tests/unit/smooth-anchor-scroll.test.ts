import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ページ内の目次（案件詳細）やエラー一覧のリンクで移動するとき、急に飛ぶと
// どこへ来たのか見失いやすい。プログラム側のスクロール（lib/motion）は
// 滑らかに動くのに、リンクの移動だけ瞬間移動で割れていたため、全画面でそろえる。
// ページ内リンクで開いた直後の位置合わせは滑らかに動かさず、
// 「視差効果を減らす」を選んでいる人には付けない。

describe('ページ内リンクのスクロール', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('操作中のページ内移動は滑らかにスクロールする', () => {
    const rule = css.match(
      /@media \(prefers-reduced-motion: no-preference\) \{\s*html:focus-within \{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('scroll-behavior: smooth;');
  });
});
