import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 日付・時刻欄の右端のカレンダー／時計の印は、押すと選択画面が開くのに
// カーソルが文字入力の形のままだと押せると分かりにくい。
// 使える欄では印の上だけ手の形にそろえる。

describe('日付・時刻欄のカレンダー印のカーソル', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('日付・時刻・日時の3種類に当たる', () => {
    expect(css).toContain("input[type='date']:not(:disabled)::-webkit-calendar-picker-indicator");
    expect(css).toContain("input[type='time']:not(:disabled)::-webkit-calendar-picker-indicator");
    expect(css).toContain(
      "input[type='datetime-local']:not(:disabled)::-webkit-calendar-picker-indicator",
    );
  });

  it('手の形のカーソルにする', () => {
    const rule = css.match(
      /input\[type='datetime-local'\]:not\(:disabled\)::-webkit-calendar-picker-indicator\s*\{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('cursor: pointer');
  });
});
