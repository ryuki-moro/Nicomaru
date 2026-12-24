import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// チェック・ラジオの四角／丸そのものの見た目を全画面でそろえる。
// 標準は globals.css の @layer base（16px・ブランド色）で、画面ごとに
// h-4 w-4 accent-primary を付けたり付けなかったりしない。
// バッジ型の選択肢（sr-only で隠すもの）は、その形のまま除く。

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

describe('チェック・ラジオの見た目', () => {
  it('globals.css の base で大きさと色をそろえている', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    const rule = css.match(/input\[type='checkbox'\],\s*input\[type='radio'\]\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    for (const utility of ['h-4', 'w-4', 'accent-primary']) {
      expect(rule?.[1]).toContain(utility);
    }
  });

  it('画面側で別の大きさ・色に上書きしていない', () => {
    const offenders: string[] = [];
    let checked = 0;
    for (const file of tsxFiles('src')) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/<input\b[\s\S]*?\/>/g)) {
        if (!/type="(?:checkbox|radio)"/.test(match[0])) continue;
        const className = match[0].match(/className="([^"]*)"/)?.[1] ?? '';
        if (className.split(/\s+/).includes('sr-only')) continue;
        checked += 1;
        const classes = className.split(/\s+/).filter(Boolean);
        const conflict = classes.some(
          (name) =>
            (/^[hw]-/.test(name) && name !== 'h-4' && name !== 'w-4') ||
            (name.startsWith('accent-') && name !== 'accent-primary'),
        );
        if (conflict) {
          const line = source.slice(0, match.index).split('\n').length;
          offenders.push(`${file}:${line} ${className}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
