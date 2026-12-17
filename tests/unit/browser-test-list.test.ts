import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

/**
 * test:d1:browser は対象ファイルを明示的に列挙するため、一覧への追加を忘れると
 * ブラウザテストが実行されないままCIが通ってしまう（#629）。
 * tests/d1/*.browser.mjs と package.json の一覧が一致することを確かめる。
 */
describe('test:d1:browser の対象一覧', () => {
  it('tests/d1 のブラウザテストがすべて一覧に含まれ、一覧のファイルが実在する', async () => {
    const packageJson = JSON.parse(
      await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { scripts?: Record<string, string> };
    const command = packageJson.scripts?.['test:d1:browser'] ?? '';
    const listed = command
      .split(/\s+/)
      .filter((token) => token.startsWith('tests/d1/'))
      .map((token) => token.slice('tests/d1/'.length));

    const onDisk = (await readdir(new URL('../d1/', import.meta.url))).filter((name) =>
      name.endsWith('.browser.mjs'),
    );

    const missingFromList = onDisk.filter((name) => !listed.includes(name));
    const missingOnDisk = listed.filter(
      (name) => name.endsWith('.browser.mjs') && !onDisk.includes(name),
    );

    expect(missingFromList, 'test:d1:browser の一覧にないブラウザテスト').toEqual([]);
    expect(missingOnDisk, '一覧にあるのに実在しないブラウザテスト').toEqual([]);
  });
});
