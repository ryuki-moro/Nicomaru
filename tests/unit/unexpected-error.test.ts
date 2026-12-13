import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

import AppError from '@/app/error';
import GlobalError from '@/app/global-error';

function Broken(): never {
  const error = new Error('SQLITE_ERROR: no such column secret_col') as Error & { digest?: string };
  error.digest = '1234567890';
  throw error;
}

function thrownBy(component: () => never) {
  try {
    renderToStaticMarkup(createElement(component));
  } catch (error) {
    return error as Error & { digest?: string };
  }
  throw new Error('例外が起きなかった');
}

it.each([
  ['error.tsx', AppError],
  ['global-error.tsx', GlobalError],
])('%s は例外の中身を出さず、案内・再試行・トップへの出口・問い合わせ番号を出す', (_, Page) => {
  const html = renderToStaticMarkup(
    createElement(Page, { error: thrownBy(Broken), reset: () => {} }),
  );
  expect(html).toContain('ページを表示できませんでした');
  expect(html).toContain('もう一度試す</button>');
  expect(html).toContain('href="/"');
  expect(html).toContain('お問い合わせ番号: 1234567890');
  expect(html).not.toContain('SQLITE_ERROR');
});

it('digest の無い例外（ブラウザ側で起きたもの）では問い合わせ番号を出さない', () => {
  const html = renderToStaticMarkup(
    createElement(AppError, { error: new Error('x'), reset: () => {} }),
  );
  expect(html).not.toContain('お問い合わせ番号');
});
