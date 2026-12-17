import { useHydrated } from '@/lib/use-hydrated';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

describe('useHydrated', () => {
  it('サーバーで描く間は false（読み込み前のボタンを無効にできる）', () => {
    const Probe = () => createElement('span', null, String(useHydrated()));
    expect(renderToString(createElement(Probe))).toContain('false');
  });
});
