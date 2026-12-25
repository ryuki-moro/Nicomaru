import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 保存中などに使えない入力欄の見た目を全画面でそろえる。
// ボタンは共通クラスで薄くなるのに、入力欄だけ通常どおり白地のままで、
// 使えないことが見た目で伝わらなかったため、標準は globals.css で決める。

describe('使えない入力欄の見た目', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('入力欄は背景と文字を控えめにし、禁止の形のカーソルにする', () => {
    const rule = css.match(/\.field:disabled\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('cursor-not-allowed');
    expect(rule?.[1]).toContain('bg-field-filled-bg');
    expect(rule?.[1]).toContain('text-text-muted');
  });

  it('共通クラスを使わない入力・選択・複数行欄も禁止の形のカーソルにする', () => {
    expect(css).toContain('input:disabled');
    expect(css).toContain('select:disabled');
    expect(css).toContain('textarea:disabled');
  });
});
