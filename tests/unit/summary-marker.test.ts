import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 折りたたみ見出しの目印（▶）を隠す指定（list-none）は Firefox では効くが、
// Safari／Chrome では専用の指定が別に要る。個別に付けた画面は2か所だけで、
// チャットのメニュー（…）では目印が残って見えるため、全画面でそろえる。
// 目印を見せる折りたたみの見た目は変わらない。

describe('折りたたみ見出しの目印', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');

  it('目印を隠す見出しでは Safari／Chrome でも隠す', () => {
    const rule = css.match(/\n {2}summary\.list-none::-webkit-details-marker \{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('display: none;');
  });
});
