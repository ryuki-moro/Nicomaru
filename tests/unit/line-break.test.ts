import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 日本語の文章の折り返し方に指定が無く、スマホ幅では「っ」「ゃ」「ー」などが
// 行頭に来ることがあった。行頭に来てはいけない文字は前の行に残す
// 厳しい折り返し方に全画面でそろえる。

describe('日本語の折り返し', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('小さい「っ」や「ー」などが行頭に来ないようにする', () => {
    const rule = css.match(/\n {2}body \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('line-break: strict');
  });
});
