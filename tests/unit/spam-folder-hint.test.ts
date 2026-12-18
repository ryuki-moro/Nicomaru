import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RECIPIENT_SPAM_FOLDER_HINT,
  SPAM_FOLDER_HINT,
  recipientSpamFolderHint,
  spamFolderHint,
} from '@/lib/spam-folder-hint';

describe('spamFolderHint (#721)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('本番（Cloudflare の D1）では迷惑メールの案内を出す', () => {
    vi.stubEnv('NEXT_PUBLIC_NICOMARU_DB', 'd1');
    expect(spamFolderHint()).toBe(SPAM_FOLDER_HINT);
    expect(SPAM_FOLDER_HINT).toContain('迷惑メール');
  });

  it('ローカル受信箱に保存するデモ・開発では出さない', () => {
    vi.stubEnv('NEXT_PUBLIC_NICOMARU_DB', 'd1-local');
    expect(spamFolderHint()).toBe('');
  });
});

describe('recipientSpamFolderHint (#908)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('本番では、職員から相手へ迷惑メールのフォルダも見てもらう案内を出す', () => {
    vi.stubEnv('NEXT_PUBLIC_NICOMARU_DB', 'd1');
    expect(recipientSpamFolderHint()).toBe(RECIPIENT_SPAM_FOLDER_HINT);
    expect(RECIPIENT_SPAM_FOLDER_HINT).toContain('迷惑メール');
  });

  it('デモ・開発では出さない', () => {
    vi.stubEnv('NEXT_PUBLIC_NICOMARU_DB', 'd1-local');
    expect(recipientSpamFolderHint()).toBe('');
  });
});
