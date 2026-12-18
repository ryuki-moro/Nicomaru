import NextLink from 'next/link';
import { describe, expect, it } from 'vitest';

import Link from '@/components/Link';

describe('アプリ内リンク（#898）', () => {
  it('既定では先読み（prefetch）しない', () => {
    const element = Link({ href: '/cases', children: '案件' });
    expect(element.type).toBe(NextLink);
    expect(element.props).toMatchObject({ href: '/cases', prefetch: false, children: '案件' });
  });

  it('prefetch を指定したときはその値を使う', () => {
    expect(Link({ href: '/cases', prefetch: true }).props.prefetch).toBe(true);
  });
});
