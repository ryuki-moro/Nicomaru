// DB の JSON 列の読み取り（#646）。壊れた行があっても一覧・詳細を 500 にしない。
import { describe, expect, it } from 'vitest';

import { readJson, readStringList } from '@/lib/json';

describe('readJson', () => {
  it('正しい JSON はそのまま読む', () => {
    expect(readJson('{"a":1}', {})).toEqual({ a: 1 });
    expect(readJson('[{"level":"high"}]', [])).toEqual([{ level: 'high' }]);
    expect(readJson('null', ['x'])).toBeNull();
  });

  it('壊れた JSON は例外を投げずに初期値を返す', () => {
    expect(readJson('{"a":', { fallback: true })).toEqual({ fallback: true });
    expect(readJson('not json', [])).toEqual([]);
  });

  it('null・未定義・空文字は初期値を返す', () => {
    expect(readJson(null, [])).toEqual([]);
    expect(readJson(undefined, null)).toBeNull();
    expect(readJson('', { empty: true })).toEqual({ empty: true });
  });
});

describe('readStringList', () => {
  it('文字列の配列だけを残す', () => {
    expect(readStringList('["family","friend"]')).toEqual(['family', 'friend']);
    expect(readStringList('["a",1,null,"b"]')).toEqual(['a', 'b']);
  });

  it('配列でない・壊れた・空の値は空配列', () => {
    expect(readStringList('{"a":1}')).toEqual([]);
    expect(readStringList('"text"')).toEqual([]);
    expect(readStringList('[broken')).toEqual([]);
    expect(readStringList(null)).toEqual([]);
  });
});
