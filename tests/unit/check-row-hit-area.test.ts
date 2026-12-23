import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// チェック・ラジオはラベルごと押せる作りなので、ラベル行の押せる高さを44px以上にそろえる。
// 標準は globals.css の .check-row（min-h-[44px]）。カード型・バッジ型の選択肢と、
// min-h-[44px] / min-h-11 / h-11 を直接付けた行は、その形のまま高さを確保しているものとして除く。
const HEIGHT_CLASSES = ['check-row', 'min-h-[44px]', 'min-h-11', 'h-11', 'card', 'badge'];

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

describe('チェック・ラジオのラベル行', () => {
  it('押せる高さ44pxを確保するクラスが付いている', () => {
    const offenders: string[] = [];
    let checked = 0;
    for (const file of tsxFiles('src')) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/g)) {
        if (!/type="(?:checkbox|radio)"/.test(match[2])) continue;
        checked += 1;
        const className = match[1].match(/className=(?:"([^"]*)"|\{`([^`]*)`\})/);
        const classes = (className?.[1] ?? className?.[2] ?? '').split(/\s+/);
        if (!HEIGHT_CLASSES.some((heightClass) => classes.includes(heightClass))) {
          const line = source.slice(0, match.index).split('\n').length;
          offenders.push(`${file}:${line}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
