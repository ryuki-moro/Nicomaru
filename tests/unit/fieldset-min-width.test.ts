import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 選択肢をまとめる枠（fieldset）は中身の最小幅より狭くなれず、
// 長い選択肢や入力欄があるとカードや画面からはみ出すことがある。
// 個別に直した画面は2か所だけだったため、全画面でそろえる。

describe('選択肢をまとめる枠の幅', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('中身より狭くなれるようにする', () => {
    const rule = css.match(/\n {2}fieldset \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('min-width: 0;');
  });
});
