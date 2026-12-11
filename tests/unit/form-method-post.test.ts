import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 画面の読み込み（hydration）が終わる前に送信されると、method の無い form は GET で送られ、
// 入力（パスワードを含む）が URL に残る。ログイン前の入力フォームは必ず POST にする。
const FILES = [
  'src/app/(public)/login/LoginForm.tsx',
  'src/app/(public)/password/PasswordForms.tsx',
  'src/app/(public)/register/[token]/RegisterForm.tsx',
  'src/app/(public)/rsvp/[token]/GuestResponseForm.tsx',
];

describe('ログイン前の入力フォーム', () => {
  it.each(FILES)('%s の form はすべて method="post"', (file) => {
    const forms = readFileSync(file, 'utf8').match(/<form\b[^>]*>/g) ?? [];
    expect(forms.length).toBeGreaterThan(0);
    for (const tag of forms) expect(tag).toContain('method="post"');
  });
});
