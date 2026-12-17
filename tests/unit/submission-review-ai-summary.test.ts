// 提出物確認画面（D02）の「AIの補助」の要約（#792）。
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { submissionRow, aiAssistStatus, latestJobForTask } = vi.hoisted(() => ({
  submissionRow: vi.fn(),
  aiAssistStatus: vi.fn(),
  latestJobForTask: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ requirePageUser: async () => ({ id: 'u1' }) }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: async () => ({}), localFiles: async () => ({}) }));
vi.mock('@/lib/d1/tasks', () => ({ submissionRow, coupleNames: async () => [] }));
vi.mock('@/lib/d1/ai', () => ({ aiAssistStatus, latestJobForTask, checkStoredCsv: vi.fn() }));
vi.mock('@/app/(staff)/submissions/[submissionId]/AiAssistDetails', () => ({
  AiAssistDetails: () => null,
}));
vi.mock('@/app/(staff)/submissions/[submissionId]/ClassificationPanel', () => ({
  ClassificationPanel: () => null,
}));
vi.mock('@/app/(staff)/submissions/[submissionId]/DefectPanel', () => ({
  DefectPanel: () => null,
}));
vi.mock('@/app/(staff)/submissions/[submissionId]/ReviewForm', () => ({
  ReviewForm: () => null,
  SubmissionFileLink: () => null,
}));

import SubmissionReviewPage from '@/app/(staff)/submissions/[submissionId]/page';

function row(reviewStatus: 'submitted') {
  return {
    id: 's1',
    submission_type: 'text',
    // 分類ジョブは提出内容の文章に紐づけて探すので、文章のある提出にする（#746）
    text_value: '乾杯の曲はおまかせでお願いします',
    selected_value: null,
    content_json: null,
    file_id: null,
    comment: null,
    review_status: reviewStatus,
    planner_feedback: '2曲目の曲名を教えてください',
    submitted_at: '2026-12-01T00:00:00Z',
    reviewed_at: '2026-12-02T00:00:00Z',
    is_latest: 1,
    case_tasks: {
      id: 't1',
      title: 'BGMリクエスト',
      description: null,
      due_date: '2026-12-10',
      status: reviewStatus,
      case_id: 'c1',
      options: null,
      wedding_cases: { id: 'c1', case_code: 'C-1', wedding_date: '2027-03-01' },
    },
    storage_files: null,
  };
}

async function render() {
  const page = await SubmissionReviewPage({ params: Promise.resolve({ submissionId: 's1' }) });
  return renderToStaticMarkup(page);
}

const job = (status: string) => ({ id: 'j1', status, output: null, reviewed_output: null });

describe('「AIの補助」の分類の要約（#792）', () => {
  beforeEach(() => {
    submissionRow.mockResolvedValue(row('submitted'));
  });

  it('AIが使えないとき、終わっていない分類を「作成中」と出さない', async () => {
    aiAssistStatus.mockResolvedValue({ available: false });
    latestJobForTask.mockImplementation(async (_d1, _user, _taskId, type: string) =>
      type === 'classification' ? job('queued') : null,
    );
    const html = await render();
    expect(html).toContain('分類 AIが使えるようになると作成します');
    expect(html).not.toContain('分類 作成中');
  });

  it('AIが使えるときは今までどおり「作成中」と出す', async () => {
    aiAssistStatus.mockResolvedValue({ available: true });
    latestJobForTask.mockImplementation(async (_d1, _user, _taskId, type: string) =>
      type === 'classification' ? job('processing') : null,
    );
    const html = await render();
    expect(html).toContain('分類 作成中');
  });
});
