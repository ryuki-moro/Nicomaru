import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 入力欄の案内文（placeholder）は、色を控えめな色にそろえてあっても
// Firefoxでは既定でさらに半透明になり、ブラウザによって読みにくさが
// 割れていた。薄さは色だけで決めるよう、全画面でそろえる。

describe('入力欄の案内文の薄さ', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('案内文をさらに半透明にしない', () => {
    const rule = css.match(/\n {2}::placeholder \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('opacity: 1;');
  });
});
