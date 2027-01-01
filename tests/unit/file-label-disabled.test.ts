import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ファイル選択は入力欄を隠してボタン風のラベルから開く作りのため、
// 登録中に入力欄を使えなくしてもラベルが通常どおりの濃さだと押せると思ってしまう。
// 使えない間はラベルごと薄くし、カーソルも禁止の形にそろえる。

describe('ファイル選択ボタンの使えない間の見た目', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('ラベルで包む作りと、入力欄の直後にラベルがある作りの両方に当たる', () => {
    expect(css).toContain("label:has(> input[type='file']:disabled)");
    expect(css).toContain("input[type='file']:disabled + label");
  });

  it('薄くしてカーソルを禁止の形にする', () => {
    const rule = css.match(
      /label:has\(> input\[type='file'\]:disabled\),\s*input\[type='file'\]:disabled \+ label\s*\{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('opacity: 0.5');
    expect(rule?.[1]).toContain('cursor: not-allowed !important');
  });
});
