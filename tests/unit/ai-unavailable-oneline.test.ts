import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {} }),
}));

import { TaskProposalPanel } from '@/app/(staff)/cases/[caseId]/meeting-notes/TaskProposalPanel';
import { SheetDraftPanel } from '@/app/(staff)/cases/[caseId]/sheet/SheetDraftPanel';
import type { AiJobView } from '@/components/ai/useAiJob';

const failedJob: AiJobView = {
  id: 'job-1',
  status: 'failed',
  output: null,
  reviewed_output: null,
  error_message: null,
};

function sheet(aiAvailable: boolean, initialJob: AiJobView | null) {
  return renderToStaticMarkup(
    createElement(SheetDraftPanel, {
      initialJob,
      aiAvailable,
      lastSeenAt: null,
      requestSlot: createElement('button', null, 'AIに要点の下書きを頼む'),
    }),
  );
}

function proposal(aiAvailable: boolean, initialJob: AiJobView | null) {
  return renderToStaticMarkup(
    createElement(TaskProposalPanel, {
      caseId: 'case-a',
      initialJob,
      aiAvailable,
      lastSeenAt: null,
    }),
  );
}

describe('AIが使えないときのAI欄を1行にまとめる（#566）', () => {
  it('準備シート: AIが使えずジョブも無いときは、見出しのカードを出さず1行の案内だけにする', () => {
    const html = sheet(false, null);
    expect(html.startsWith('<details')).toBe(true);
    expect(html).toContain('ただいまAI補助（要点の下書き）を利用できません（詳細）');
    expect(html).toContain('シートの内容はそのまま印刷できます');
    expect(html).not.toContain('class="card"');
    expect(html).not.toContain('AIによる要点の下書き（要確認）');
  });

  it('打ち合わせ記録: AIが使えずジョブも無いときは、見出しのカードを出さず1行の案内だけにする', () => {
    const html = proposal(false, null);
    expect(html.startsWith('<details')).toBe(true);
    expect(html).toContain('ただいまAI補助（起票案）を利用できません（詳細）');
    expect(html).toContain('案件詳細から手で追加できます');
    expect(html).not.toContain('class="card"');
    expect(html).not.toContain('AIによる起票案（要確認）');
  });

  it('AIが使えるときは、これまでどおり見出しのカードを出す', () => {
    const sheetHtml = sheet(true, null);
    expect(sheetHtml).toContain('AIによる要点の下書き（要確認）');
    expect(sheetHtml).toContain('AIに要点の下書きを頼む');
    const proposalHtml = proposal(true, null);
    expect(proposalHtml).toContain('AIによる起票案（要確認）');
    expect(proposalHtml).toContain('AIがやることの案を作ります');
  });

  it('AIが使えなくてもジョブがあるときは、カードの中で結果（失敗など）を見せる', () => {
    expect(sheet(false, failedJob)).toContain('AIによる要点の下書き（要確認）');
    expect(proposal(false, failedJob)).toContain('AIによる起票案（要確認）');
  });
});
