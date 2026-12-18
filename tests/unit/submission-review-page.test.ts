// 提出物確認画面（D02）の確認後の表示（#790）。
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
vi.mock('@/lib/d1/ai', () => ({ aiAssistStatus, latestJobForTask }));
vi.mock('@/app/(staff)/submissions/[submissionId]/AiAssistDetails', () => ({
  AiAssistDetails: () => null,
}));
vi.mock('@/app/(staff)/submissions/[submissionId]/ClassificationPanel', () => ({
  ClassificationPanel: () => null,
}));
vi.mock('@/app/(staff)/submissions/[submissionId]/ReviewForm', () => ({
  ReviewForm: () => null,
}));
vi.mock('@/components/tasks/FileOpenButton', () => ({ FileOpenButton: () => null }));

import SubmissionReviewPage from '@/app/(staff)/submissions/[submissionId]/page';

function row(reviewStatus: 'needs_fix' | 'confirmed') {
  return {
    id: 's1',
    submission_type: 'text',
    text_value: null,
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
    previous_return: null as null | Record<string, unknown>,
  };
}

async function render() {
  const page = await SubmissionReviewPage({ params: Promise.resolve({ submissionId: 's1' }) });
  return renderToStaticMarkup(page);
}

describe('提出物確認画面の確認後の見出し（#790）', () => {
  beforeEach(() => {
    aiAssistStatus.mockResolvedValue({ available: true });
    latestJobForTask.mockResolvedValue(null);
  });

  it('差し戻した提出は「修正をお願いした内容」と出す', async () => {
    submissionRow.mockResolvedValue(row('needs_fix'));
    const html = await render();
    expect(html).toContain('修正をお願いした内容');
    expect(html).toContain('に修正をお願いしました。');
    expect(html).not.toContain('確認済みの内容');
  });

  it('確認済みにした提出は今までどおり「確認済みの内容」と出す', async () => {
    submissionRow.mockResolvedValue(row('confirmed'));
    const html = await render();
    expect(html).toContain('確認済みの内容');
    expect(html).toContain('に確認結果を登録しました。');
    expect(html).not.toContain('修正をお願いした内容');
  });
});

describe('再提出の確認画面（#779）', () => {
  beforeEach(() => {
    aiAssistStatus.mockResolvedValue({ available: true });
    latestJobForTask.mockResolvedValue(null);
  });

  it('直前の差し戻しコメントを日時・書いた人と一緒に出す', async () => {
    submissionRow.mockResolvedValue({
      ...row('confirmed'),
      previous_return: {
        planner_feedback: '乾杯の曲名を指定してください',
        reviewed_at: '2026-12-01T03:00:00Z',
        reviewer_name: '佐藤 花子',
      },
    });
    const html = await render();
    expect(html).toContain('前回の修正のお願い');
    expect(html).toContain('乾杯の曲名を指定してください');
    expect(html).toContain('佐藤 花子');
  });

  it('初回の提出では出さない', async () => {
    submissionRow.mockResolvedValue(row('confirmed'));
    expect(await render()).not.toContain('前回の修正のお願い');
  });
});
