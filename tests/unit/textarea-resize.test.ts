import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 複数行の入力欄の大きさ変更を縦だけにそろえる。
// 横に広げるとカードや画面からはみ出して横スクロールが出るため、
// 標準は globals.css の @layer base で決め、画面ごとに付けたり付けなかったりしない。

describe('複数行の入力欄の大きさ変更', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('縦だけに変更できるようにそろえている', () => {
    const rule = css.match(/textarea\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('resize: vertical');
  });
});
