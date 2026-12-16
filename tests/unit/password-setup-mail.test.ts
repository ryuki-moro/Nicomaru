import { describe, expect, it } from 'vitest';
import { passwordSetupMessage } from '@/lib/notify/mailer';

const base = {
  to: 'a@example.test',
  displayName: '検証',
  roleLabel: '式場管理者',
  actionLink: 'https://app.test/set',
};

describe('passwordSetupMessage', () => {
  it('プランナー宛ては式場の管理者へ、式場管理者宛ては運営へ再送を頼むよう案内する', () => {
    expect(passwordSetupMessage(base).text).toContain('式場の管理者に再送を依頼');
    const admin = passwordSetupMessage({ ...base, isAdmin: true }).text;
    expect(admin).toContain('運営（システム管理者）に再送を依頼');
    expect(admin).toContain('「パスワードをお忘れの方」');
  });
});
