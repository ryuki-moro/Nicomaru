import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 押せる要素のカーソルを全画面でそろえる。
// 標準は globals.css の @layer base で、ボタン・折りたたみ見出し・
// 選択欄・チェック・ラジオは手の形、使えないボタンは禁止の形にする。
// 画面ごとに cursor-pointer を付けたり付けなかったりしない。

describe('押せる要素のカーソル', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('押せる要素は手の形にそろえている', () => {
    const rule = css.match(
      /button:not\(:disabled\),\s*summary,\s*select:not\(:disabled\),\s*input\[type='checkbox'\]:not\(:disabled\),\s*input\[type='radio'\]:not\(:disabled\)\s*\{([^}]*)\}/,
    );
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('cursor: pointer');
  });

  it('使えないボタンは禁止の形にそろえている', () => {
    const rule = css.match(/button:disabled\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('cursor: not-allowed');
  });
});
