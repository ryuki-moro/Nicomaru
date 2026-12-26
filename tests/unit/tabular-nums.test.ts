import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 日付・時刻・件数など数字が多い画面（表は16か所）で、数字ごとに幅が違うと
// 行ごとに桁の位置がずれて読み比べにくい。等幅数字の指定はどこにも無かったため、
// body で全画面に効かせる。数字以外の文字の見た目は変わらない。

describe('数字の幅', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('body で数字の幅をそろえる', () => {
    const rule = css.match(/\n {2}body \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('font-variant-numeric: tabular-nums');
  });
});
