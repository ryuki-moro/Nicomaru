import { describe, expect, it } from 'vitest';

import { loginHrefFor, loginPathFor } from '@/lib/auth/login-path';

describe('loginPathFor', () => {
  it('戻り先がないときは新郎新婦の入口', () => {
    expect(loginPathFor(null)).toBe('/login');
    expect(loginPathFor(undefined)).toBe('/login');
  });
  it('マイページは新郎新婦の入口', () => {
    expect(loginPathFor('/mypage')).toBe('/login');
    expect(loginPathFor('/mypage/tasks?tab=done')).toBe('/login');
  });
  it('マイページ以外はスタッフの入口', () => {
    expect(loginPathFor('/cases')).toBe('/login/staff');
    expect(loginPathFor('/venues/v1')).toBe('/login/staff');
    expect(loginPathFor('/mypageX')).toBe('/login/staff');
  });
});

describe('loginHrefFor', () => {
  it('戻り先を next に載せる', () => {
    expect(loginHrefFor('/cases?tab=open')).toBe('/login/staff?next=%2Fcases%3Ftab%3Dopen');
    expect(loginHrefFor('/mypage')).toBe('/login?next=%2Fmypage');
    expect(loginHrefFor(null)).toBe('/login');
  });
});
