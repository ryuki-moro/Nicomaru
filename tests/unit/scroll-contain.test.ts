import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// チャットの履歴・表・タブなど画面の中でスクロールする場所は、
// 端まで来ると背後のページまで一緒に動いて位置を見失いやすい。
// 内側のスクロールが外へ伝わらないよう全画面でそろえる。

describe('内側スクロールの伝わり止め', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('表と縦横のスクロール場所に当たる', () => {
    expect(css).toContain('.table-wrap,');
    expect(css).toContain("[class~='overflow-x-auto']");
    expect(css).toContain("[class~='overflow-y-auto']");
    expect(css).toContain("[class~='lg:overflow-y-auto']");
  });

  it('スクロールを内側で止める', () => {
    const rule = css.match(/\[class~='lg:overflow-y-auto'\]\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('overscroll-behavior: contain');
  });
});
