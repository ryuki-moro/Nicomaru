import { describe, expect, it } from 'vitest';

import { guardedHref } from '@/lib/use-unsaved-guard';

const current = { origin: 'https://app.test', pathname: '/mypage/seating', search: '' };
const click = (over: Partial<Parameters<typeof guardedHref>[0]> = {}) => ({
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
  ...over,
});
const anchor = (attrs: Record<string, string>) => ({
  getAttribute: (name: string) => attrs[name] ?? null,
  hasAttribute: (name: string) => name in attrs,
});

describe('未保存のまま画面内のリンクで離れるときに止めるか（#666）', () => {
  it('ヘッダー・下部ナビ・戻るリンクなど、同じアプリの別の画面へのリンクは止めて移り先を返す', () => {
    expect(guardedHref(click(), anchor({ href: '/cases' }), current)).toBe('/cases');
    expect(guardedHref(click(), anchor({ href: '/mypage/tasks?status=open' }), current)).toBe(
      '/mypage/tasks?status=open',
    );
    expect(guardedHref(click(), anchor({ href: '../mypage' }), current)).toBe('/mypage');
    expect(guardedHref(click(), anchor({ href: 'https://app.test/mypage' }), current)).toBe(
      '/mypage',
    );
  });

  it('同じ画面でクエリだけが違うリンク（会場の下見など）も止める', () => {
    expect(guardedHref(click(), anchor({ href: '/mypage/seating?layout=a' }), current)).toBe(
      '/mypage/seating?layout=a',
    );
  });

  it('新しいタブで開く操作は、編集内容を失わないので止めない', () => {
    expect(guardedHref(click({ ctrlKey: true }), anchor({ href: '/cases' }), current)).toBeNull();
    expect(guardedHref(click({ metaKey: true }), anchor({ href: '/cases' }), current)).toBeNull();
    expect(guardedHref(click({ shiftKey: true }), anchor({ href: '/cases' }), current)).toBeNull();
    expect(guardedHref(click({ button: 1 }), anchor({ href: '/cases' }), current)).toBeNull();
    expect(guardedHref(click(), anchor({ href: '/cases', target: '_blank' }), current)).toBeNull();
  });

  it('別サイト・ダウンロード・同じ画面の中の移動・すでに止められたクリックは止めない', () => {
    expect(guardedHref(click(), anchor({ href: 'https://example.com/' }), current)).toBeNull();
    expect(guardedHref(click(), anchor({ href: 'mailto:a@example.com' }), current)).toBeNull();
    expect(
      guardedHref(click(), anchor({ href: '/files/a.pdf', download: '' }), current),
    ).toBeNull();
    expect(guardedHref(click(), anchor({ href: '#tables' }), current)).toBeNull();
    expect(guardedHref(click(), anchor({ href: '/mypage/seating#tables' }), current)).toBeNull();
    expect(
      guardedHref(click({ defaultPrevented: true }), anchor({ href: '/cases' }), current),
    ).toBeNull();
  });
});
