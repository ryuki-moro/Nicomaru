import { describe, expect, it } from 'vitest';

import { meetingNoteCopy } from '@/app/(staff)/cases/[caseId]/meeting-notes/meetingNoteCopy';

describe('打ち合わせ記録の入力欄の文言（#599）', () => {
  it('AIが使えるときは、保存するとAIが案を作ることを案内する', () => {
    const copy = meetingNoteCopy(true);
    expect(copy.hint).toContain('保存すると、AIがやることの案を作ります。');
    expect(copy.submitLabel).toBe('記録して案を作る');
  });

  it('AIが使えないときは、AIが案を作るとは書かない', () => {
    const copy = meetingNoteCopy(false);
    expect(copy.hint).toBe('決まったこと・やることになりそうなことを書いてください。');
    expect(copy.hint).not.toContain('AI');
    expect(copy.submitLabel).toBe('記録する');
  });
});
