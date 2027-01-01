import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// チェック・ラジオはラベルごと押せる作りのため、保存中に使えなくしても
// ラベルが通常どおりの濃さで手の形のカーソルのままだと押せると思ってしまう。
// 使えない間は行ごと薄くし、カーソルも禁止の形にそろえる。

describe('チェック・ラジオの行の使えない間の見た目', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('チェックとラジオの両方に当たる', () => {
    expect(css).toContain("label:has(> input[type='checkbox']:disabled)");
    expect(css).toContain("label:has(> input[type='radio']:disabled)");
  });

  it('薄くしてカーソルを禁止の形にする', () => {
    const rule = css.match(
      /label:has\(> input\[type='checkbox'\]:disabled\),\s*label:has\(> input\[type='radio'\]:disabled\)\s*\{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('opacity: 0.5');
    expect(rule?.[1]).toContain('cursor: not-allowed !important');
  });
});
