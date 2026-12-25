import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 長いURLやメールアドレスなど、空白のない長い文字列がカードや画面からはみ出さないようにする。
// 改行を残して文章を表示する場所（whitespace-pre-wrap）は31か所あるが、
// 折り返しの指定（break-words）が付いているのは4か所だけで、残りは画面ごとに割れていたため、
// 標準は globals.css の body で決めて全画面に効かせる。

describe('長い文字列の折り返し', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('bodyで、はみ出す長い文字列だけを折り返す', () => {
    const rule = css.match(/body\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('overflow-wrap: break-word');
  });
});
