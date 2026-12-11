import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireCaseWorker: vi.fn(),
  localDB: vi.fn(),
  jobRow: vi.fn(),
  aiAssistStatus: vi.fn(),
  startAiProcessing: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ requireCaseWorker: mocks.requireCaseWorker }));
vi.mock('@/lib/d1/runtime', () => ({ localDB: mocks.localDB }));
vi.mock('@/lib/d1/ai', () => ({
  jobRow: mocks.jobRow,
  aiAssistStatus: mocks.aiAssistStatus,
  reviewJob: vi.fn(),
  startAiProcessing: mocks.startAiProcessing,
}));

import { GET } from '@/app/api/ai/jobs/[jobId]/route';
import { AiJobState } from '@/components/ai/AiNotice';
import { useAiJob, type AiJobView } from '@/components/ai/useAiJob';
import { AI_PENDING_MESSAGE, AI_UNAVAILABLE_MESSAGE } from '@/lib/ai/aiMessages';

const queued: AiJobView = {
  id: 'job-1',
  status: 'queued',
  output: null,
  reviewed_output: null,
  error_message: null,
};

function Probe({ job, aiAvailable }: { job: AiJobView | null; aiAvailable?: boolean }) {
  const { unavailable } = useAiJob(job, aiAvailable);
  return createElement('span', null, unavailable ? 'unavailable' : 'ok');
}
const probe = (job: AiJobView | null, aiAvailable?: boolean) =>
  renderToStaticMarkup(createElement(Probe, { job, aiAvailable }));

describe('AIが使えないときの待ち (#497)', () => {
  it('依頼中のジョブがあってAIが使えないときだけ unavailable になる', () => {
    expect(probe(queued, false)).toContain('unavailable');
    expect(probe(queued, true)).toContain('ok');
    expect(probe(queued)).toContain('ok');
    expect(probe({ ...queued, status: 'done' }, false)).toContain('ok');
    expect(probe(null, false)).toContain('ok');
  });

  it('依頼中の表示は、使えないときは「使えない」旨に切り替わる', () => {
    const state = (unavailable: boolean) =>
      renderToStaticMarkup(
        createElement(AiJobState, {
          status: 'queued',
          errorMessage: null,
          fallback: '手で追加できます。',
          unavailable,
        }),
      );
    expect(state(false)).toContain(AI_PENDING_MESSAGE);
    const html = state(true);
    expect(html).toContain(AI_UNAVAILABLE_MESSAGE);
    expect(html).toContain('手で追加できます。');
    expect(html).not.toContain(AI_PENDING_MESSAGE);
  });
});

describe('GET /api/ai/jobs/{jobId}', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireCaseWorker.mockResolvedValue({ id: 'staff-1', role: 'planner' });
    mocks.localDB.mockResolvedValue({});
    mocks.jobRow.mockResolvedValue(queued);
  });
  const call = () =>
    GET(new Request('http://127.0.0.1:3104/api/ai/jobs/job-1'), {
      params: Promise.resolve({ jobId: 'job-1' }),
    });

  it('ジョブにAIの使えるかどうかを添えて返す', async () => {
    mocks.aiAssistStatus.mockResolvedValue({ available: false, lastSeenAt: null });
    const body = await (await call()).json();
    expect(body.data ?? body).toMatchObject({ id: 'job-1', ai_available: false });
    mocks.aiAssistStatus.mockResolvedValue({ available: true, lastSeenAt: 'x' });
    const again = await (await call()).json();
    expect(again.data ?? again).toMatchObject({ ai_available: true });
    expect(mocks.startAiProcessing).toHaveBeenCalledTimes(2);
  });
});
