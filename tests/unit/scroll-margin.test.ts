import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ページ内リンクやエラー一覧から該当欄へ飛ぶと、飛び先が画面の上端に
// ぴったり付いて、すぐ上にある項目名が見切れてしまう。余白の指定があるのは
// 案件詳細の目次など一部だけで、エラー一覧の飛び先には無かったため、
// 全画面でそろえる。個別に大きく指定した画面は utilities 層が優先される。

describe('ページ内移動の飛び先の余白', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('飛び先の上に余白を空ける', () => {
    const rule = css.match(/\n {2}\[id\] \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('scroll-margin-top: 1rem;');
  });
});
