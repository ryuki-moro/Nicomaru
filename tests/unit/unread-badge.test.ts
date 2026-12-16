import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { UnreadBadge } from '@/components/chat/UnreadBadge';

describe('UnreadBadge (#498)', () => {
  const html = (count: number) => renderToStaticMarkup(createElement(UnreadBadge, { count }));

  it('数字だけでなく「未読」の文字を出す', () => {
    expect(html(3)).toContain('未読3');
    expect(html(120)).toContain('未読99+');
  });

  it('0件のときは何も出さない', () => {
    expect(html(0)).toBe('');
  });
});
